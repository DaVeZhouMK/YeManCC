// Inert transport: all WinHTTP calls are replaced; only fixture file IO and SHA-256 are real.
// Match the actual native preamble before including the Windows SDK.
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifdef YMCC_MANIFEST_LOOPBACK
#include <winsock2.h>
#endif
#include <windows.h>
#include <winhttp.h>
#include <winioctl.h>
#include <wincrypt.h>
#include "json.hpp"
#include "update_download_resume.h"
#include "update_download_routes.h"
#include "update_config_state.h"
#include "update_download_control.h"
#include "update_cache_maintenance.h"
#include "update_install_recovery.h"
#include "update_stage_cleanup.h"
#include "version.h"
#include "shared_game_media_capacity.h"
#include "sleep_power_state.h"
#include "sleep_power_revocation.h"
#include <algorithm>
#include <atomic>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <functional>
#include <future>
#include <iostream>
#include <map>
#include <set>
#include <mutex>
#include <optional>
#include <thread>
#include <chrono>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>
using json = nlohmann::json;
namespace fspath = std::filesystem;
static int checks = 0;
static void check(bool condition, const char* label) {
    ++checks;
    if (!condition) throw std::runtime_error(std::string("FAIL: ") + label);
}
static bool makeFixtureJunction(const fspath::path& link,const fspath::path& target) {
    fspath::create_directories(link);
    const auto print=fspath::absolute(target).wstring(),sub=std::wstring(L"\\??\\")+print;
    const auto pathBytes=(sub.size()+1+print.size()+1)*sizeof(wchar_t);
    std::vector<unsigned char> buffer(16+pathBytes,0);
    const DWORD tag=IO_REPARSE_TAG_MOUNT_POINT;memcpy(buffer.data(),&tag,4);
    const USHORT dataBytes=static_cast<USHORT>(8+pathBytes),subLength=static_cast<USHORT>(sub.size()*2),printOffset=static_cast<USHORT>((sub.size()+1)*2),printLength=static_cast<USHORT>(print.size()*2);
    memcpy(buffer.data()+4,&dataBytes,2);memcpy(buffer.data()+10,&subLength,2);memcpy(buffer.data()+12,&printOffset,2);memcpy(buffer.data()+14,&printLength,2);
    memcpy(buffer.data()+16,sub.data(),subLength);memcpy(buffer.data()+16+printOffset,print.data(),printLength);
    HANDLE handle=CreateFileW(link.c_str(),GENERIC_WRITE,0,nullptr,OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT,nullptr);
    if(handle==INVALID_HANDLE_VALUE)return false;
    DWORD used=0;const bool ok=DeviceIoControl(handle,FSCTL_SET_REPARSE_POINT,buffer.data(),static_cast<DWORD>(buffer.size()),nullptr,0,&used,nullptr)!=FALSE;CloseHandle(handle);return ok;
}
struct Scenario {
    DWORD status = 200;
    std::map<DWORD, std::string> headers;
    std::string body;
    size_t failAfter = SIZE_MAX;
    bool cancelAtFailure = false;
    bool gameAfterFirstRead = false;
    bool stallHeaders = false, stallBody = false, failCallbackRegistration = false, failCallbackContext = false;
    size_t stallBodyAfter=SIZE_MAX;
    size_t chunkLimit=SIZE_MAX;
    ULONGLONG readTickMs=0, advanceAtStallMs=0;
    std::function<void()> onHeaders;
    DWORD sendError = 0;
};
static std::vector<Scenario> scenarios;
static size_t requestCount = 0, cursor = 0;
static Scenario current;
static std::vector<std::wstring> requestHeaders;
static std::vector<std::wstring> requestHosts;
static std::atomic<bool> g_poolCancel{false};
static std::mutex g_updateOperationMtx;
static ymcc::update_download::Control g_updateDownloadControl;
static std::atomic<bool> g_updateGameDetected{false};
static std::atomic<ULONGLONG> fixtureTick{1000};
static std::atomic<ULONGLONG> g_updateGameObservationTick{1000};
static fspath::path fixtureRoot, dataRoot;
static std::vector<json> progressEvents;
static int metadataWrites = 0, failMetadataWrite = 0;
static std::atomic<int> failInitialProbes{0};
static HANDLE fixtureHeadersEvent=nullptr;
static HANDLE fixtureSyncManifestRelease=nullptr;
static int fixtureClosedHandles=0;
static WINHTTP_STATUS_CALLBACK fixtureCallback=nullptr;
static DWORD_PTR fixtureCallbackContext=0;
static WINHTTP_STATUS_CALLBACK fakeWinHttpSetStatusCallback(HINTERNET,WINHTTP_STATUS_CALLBACK callback,DWORD,DWORD_PTR) {
    if(current.failCallbackRegistration){SetLastError(ERROR_ACCESS_DENIED);return WINHTTP_INVALID_STATUS_CALLBACK;}
    const auto previous=fixtureCallback;fixtureCallback=callback;return previous;
}
static std::atomic<DWORD> lastAccessType{0};
static HINTERNET fakeWinHttpOpen(LPCWSTR, DWORD access, LPCWSTR, LPCWSTR, DWORD) {
    lastAccessType=access;
    if(failInitialProbes.load()>0 && failInitialProbes.fetch_sub(1)>0) {
        SetLastError(ERROR_WINHTTP_CANNOT_CONNECT);
        return nullptr;
    }
    fixtureCallback=nullptr;fixtureCallbackContext=0;
    if (requestCount >= scenarios.size()) throw std::runtime_error("FIXTURE_FORBIDS_UNPLANNED_NETWORK_REQUEST");
    current = scenarios[requestCount++]; cursor = 0; requestHeaders.emplace_back();
    return reinterpret_cast<HINTERNET>(1);
}
static HINTERNET fakeWinHttpConnect(HINTERNET, LPCWSTR host, INTERNET_PORT, DWORD) {
    requestHosts.emplace_back(host);
    return reinterpret_cast<HINTERNET>(2);
}
static HINTERNET fakeWinHttpOpenRequest(HINTERNET, LPCWSTR, LPCWSTR, LPCWSTR, LPCWSTR, LPCWSTR*, DWORD) { return reinterpret_cast<HINTERNET>(3); }
static BOOL fakeWinHttpSetOption(HINTERNET,DWORD option,LPVOID value,DWORD) {
    if(option==WINHTTP_OPTION_CONTEXT_VALUE&&current.failCallbackContext){SetLastError(ERROR_ACCESS_DENIED);return FALSE;}
    if(option==WINHTTP_OPTION_CONTEXT_VALUE)fixtureCallbackContext=*static_cast<DWORD_PTR*>(value);
    return TRUE;
}
static BOOL fakeWinHttpAddRequestHeaders(HINTERNET, LPCWSTR value, DWORD, DWORD) { requestHeaders.back() += value; return TRUE; }
static BOOL fakeWinHttpSendRequest(HINTERNET handle,LPCWSTR,DWORD,LPVOID,DWORD,DWORD,DWORD_PTR context) {
    if(current.sendError){SetLastError(current.sendError);return FALSE;}
    if(fixtureCallback&&context)fixtureCallback(handle,context,WINHTTP_CALLBACK_STATUS_SENDREQUEST_COMPLETE,nullptr,0);return TRUE;
}
static BOOL fakeWinHttpReceiveResponse(HINTERNET handle,LPVOID) {
    if (current.onHeaders) current.onHeaders();
    if(current.stallHeaders){
        fixtureTick+=current.advanceAtStallMs;
        if(fixtureHeadersEvent)SetEvent(fixtureHeadersEvent);
        if(fixtureSyncManifestRelease&&!fixtureCallbackContext&&WaitForSingleObject(fixtureSyncManifestRelease,3000)!=WAIT_OBJECT_0){SetLastError(ERROR_WINHTTP_TIMEOUT);return FALSE;}
        return TRUE;
    }
    if(fixtureCallback&&fixtureCallbackContext)fixtureCallback(handle,fixtureCallbackContext,WINHTTP_CALLBACK_STATUS_HEADERS_AVAILABLE,nullptr,0);return TRUE;
}
static BOOL fakeWinHttpCloseHandle(HINTERNET handle) {
    ++fixtureClosedHandles;
    if(handle==reinterpret_cast<HINTERNET>(3)&&fixtureCallback&&fixtureCallbackContext){const auto context=fixtureCallbackContext;fixtureCallbackContext=0;fixtureCallback(handle,context,WINHTTP_CALLBACK_STATUS_HANDLE_CLOSING,nullptr,0);}return TRUE;
}
static BOOL fakeWinHttpQueryHeaders(HINTERNET, DWORD query, LPCWSTR, LPVOID output, LPDWORD bytes, LPDWORD) {
    if (query == (WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER)) {
        *static_cast<DWORD*>(output) = current.status; *bytes = sizeof(DWORD); return TRUE;
    }
    auto header = current.headers.find(query);
    if (header == current.headers.end()) { SetLastError(ERROR_WINHTTP_HEADER_NOT_FOUND); return FALSE; }
    std::wstring value(header->second.begin(), header->second.end());
    const DWORD required = static_cast<DWORD>((value.size() + 1) * sizeof(wchar_t));
    if (!output || *bytes < required) { *bytes = required; SetLastError(ERROR_INSUFFICIENT_BUFFER); return FALSE; }
    std::memcpy(output, value.c_str(), required); *bytes = required; return TRUE;
}
static BOOL fakeWinHttpQueryDataAvailable(HINTERNET, LPDWORD available) {
    if (cursor >= current.failAfter) {
        if (current.cancelAtFailure) g_poolCancel.store(true);
        SetLastError(ERROR_WINHTTP_CONNECTION_ERROR); return FALSE;
    }
    DWORD bytes=static_cast<DWORD>((std::min)(current.body.size()-cursor,current.failAfter-cursor));
    if(available)*available=bytes;else if(fixtureCallback&&fixtureCallbackContext)fixtureCallback(reinterpret_cast<HINTERNET>(3),fixtureCallbackContext,WINHTTP_CALLBACK_STATUS_DATA_AVAILABLE,&bytes,sizeof(bytes));
    return TRUE;
}
static BOOL fakeWinHttpReadData(HINTERNET, LPVOID output, DWORD wanted, LPDWORD read) {
    if(current.stallBody||cursor>=current.stallBodyAfter){
        fixtureTick+=current.advanceAtStallMs;
        if(fixtureHeadersEvent)SetEvent(fixtureHeadersEvent);
        return TRUE;
    }
    if(cursor>=current.failAfter){if(current.cancelAtFailure)g_poolCancel=true;SetLastError(ERROR_WINHTTP_CONNECTION_ERROR);return FALSE;}
    const DWORD bytes=static_cast<DWORD>((std::min)({static_cast<size_t>(wanted),current.body.size()-cursor,current.failAfter-cursor,current.chunkLimit}));
    fixtureTick+=current.readTickMs;
    std::memcpy(output,current.body.data()+cursor,bytes);cursor+=bytes;if(current.gameAfterFirstRead)g_updateGameDetected=true;
    if(read)*read=bytes;else if(fixtureCallback&&fixtureCallbackContext)fixtureCallback(reinterpret_cast<HINTERNET>(3),fixtureCallbackContext,WINHTTP_CALLBACK_STATUS_READ_COMPLETE,output,bytes);
    return TRUE;
}
static ULONGLONG fakeGetTickCount64() { return ++fixtureTick; }
static std::function<void()> onFixtureSleep;
static void fakeSleep(DWORD ms) {
    fixtureTick += ms;
    if(onFixtureSleep) { auto callback=std::move(onFixtureSleep);onFixtureSleep=nullptr;callback(); }
}
#ifdef YMCC_MANIFEST_LOOPBACK
static INTERNET_PORT fixtureLoopbackPort=0;
static std::atomic<unsigned> fixtureRealHeaderWaits=0,fixtureRealBodyWaits=0,fixtureRealCloses=0,fixtureRealFinalCallbacks=0;
static std::atomic<unsigned> fixtureRealHeaderStarts=0,fixtureRealSendReturns=0,fixtureRealSendCallbacks=0;
static std::atomic<WINHTTP_STATUS_CALLBACK> fixtureRealCallback=nullptr;
static HINTERNET fixtureRealOpen(LPCWSTR agent,DWORD,LPCWSTR,LPCWSTR,DWORD flags){
    return ::WinHttpOpen(agent,WINHTTP_ACCESS_TYPE_NO_PROXY,WINHTTP_NO_PROXY_NAME,WINHTTP_NO_PROXY_BYPASS,flags);
}
static HINTERNET fixtureRealConnect(HINTERNET session,LPCWSTR host,INTERNET_PORT port,DWORD reserved){
    if(wcscmp(host,L"127.0.0.1")!=0||!fixtureLoopbackPort||port!=fixtureLoopbackPort)throw std::runtime_error("FIXTURE_FORBIDS_NONLOOPBACK");
    return ::WinHttpConnect(session,host,port,reserved);
}
static void CALLBACK fixtureRealStatus(HINTERNET handle,DWORD_PTR context,DWORD status,LPVOID data,DWORD size){
    if(context&&status==WINHTTP_CALLBACK_STATUS_SENDREQUEST_COMPLETE)++fixtureRealSendCallbacks;
    if(const auto callback=fixtureRealCallback.load())callback(handle,context,status,data,size);
    if(context&&status==WINHTTP_CALLBACK_STATUS_HANDLE_CLOSING)++fixtureRealFinalCallbacks;
}
static WINHTTP_STATUS_CALLBACK fixtureRealSetCallback(HINTERNET handle,WINHTTP_STATUS_CALLBACK callback,DWORD flags,DWORD_PTR reserved){
    fixtureRealCallback=callback;return ::WinHttpSetStatusCallback(handle,fixtureRealStatus,flags,reserved);
}
static BOOL fixtureRealSend(HINTERNET handle,LPCWSTR headers,DWORD headSize,LPVOID body,DWORD bodySize,DWORD totalSize,DWORD_PTR context){
    const auto ok=::WinHttpSendRequest(handle,headers,headSize,body,bodySize,totalSize,context);++fixtureRealSendReturns;return ok;
}
static BOOL fixtureRealHeaders(HINTERNET handle,LPVOID reserved){++fixtureRealHeaderStarts;const auto ok=::WinHttpReceiveResponse(handle,reserved);++fixtureRealHeaderWaits;return ok;}
static BOOL fixtureRealRead(HINTERNET handle,LPVOID data,DWORD size,LPDWORD read){const auto ok=::WinHttpReadData(handle,data,size,read);++fixtureRealBodyWaits;return ok;}
static BOOL fixtureRealClose(HINTERNET handle){const auto ok=::WinHttpCloseHandle(handle);if(ok)++fixtureRealCloses;return ok;}
#define WinHttpOpen fixtureRealOpen
#define WinHttpConnect fixtureRealConnect
#define WinHttpSetStatusCallback fixtureRealSetCallback
#define WinHttpSendRequest fixtureRealSend
#define WinHttpReceiveResponse fixtureRealHeaders
#define WinHttpReadData fixtureRealRead
#define WinHttpCloseHandle fixtureRealClose
#else
#define WinHttpOpen fakeWinHttpOpen
#define WinHttpConnect fakeWinHttpConnect
#define WinHttpOpenRequest fakeWinHttpOpenRequest
#define WinHttpSetOption fakeWinHttpSetOption
#define WinHttpSetStatusCallback fakeWinHttpSetStatusCallback
#define WinHttpAddRequestHeaders fakeWinHttpAddRequestHeaders
#define WinHttpSendRequest fakeWinHttpSendRequest
#define WinHttpReceiveResponse fakeWinHttpReceiveResponse
#define WinHttpCloseHandle fakeWinHttpCloseHandle
#define WinHttpQueryHeaders fakeWinHttpQueryHeaders
#define WinHttpQueryDataAvailable fakeWinHttpQueryDataAvailable
#define WinHttpReadData fakeWinHttpReadData
#define GetTickCount64 fakeGetTickCount64
#define Sleep fakeSleep
#endif
#include "http_request_deadline.h"
static constexpr DWORD DEFAULT_HTTP_TIMEOUT_MS = 5000;
static constexpr DWORD UPDATE_HTTP_IO_TIMEOUT_MS = 120000;
static constexpr DWORD UPDATE_RETRY_INTERVAL_MS = 5000;
static std::wstring U2W(const std::string& s) { return std::wstring(s.begin(), s.end()); }
static std::string W2U(const std::wstring& s) { return std::string(s.begin(), s.end()); }
static std::string trim_ascii(const std::string& s) { return ymcc::update_download::trimHeader(s); }
static std::string ascii_lower(std::string s) { for (char& c : s) if (c >= 'A' && c <= 'Z') c += 'a' - 'A'; return s; }
#ifdef YMCC_MANIFEST_LOOPBACK
//__PRODUCTION_MANIFEST_SETUP__
#else
static void setHttpTimeouts(HINTERNET, DWORD = DEFAULT_HTTP_TIMEOUT_MS) {}
#endif
static std::string downloadWinHttpError(const char* api, DWORD error) { return std::string(api) + ':' + std::to_string(error); }
static bool isSteamHostName(const wchar_t*) { return false; }
#ifdef YMCC_MANIFEST_LOOPBACK
//__PRODUCTION_MANIFEST_CRACK_URL__
#else
static bool crackHttpUrl(const std::string& url, URL_COMPONENTS& uc, wchar_t* host, wchar_t*, wchar_t*, std::wstring& objectPath) {
    if (url.rfind("https://", 0) != 0) return false;
    const auto slash=url.find('/',8);
    if(slash==std::string::npos||slash-8>=256)return false;
    const auto authority=U2W(url.substr(8,slash-8));
    uc.nScheme = INTERNET_SCHEME_HTTPS; uc.nPort = 443; std::wcscpy(host, authority.c_str());
    objectPath=U2W(url.substr(slash));return true;
}
#endif
//__PRODUCTION_ACTIVITY_ADMISSION__
//__PRODUCTION_RESULT_DECLARATION__
//__PRODUCTION_TRANSPORT__
static std::string sha256File(const std::wstring& path);
static void fixtureCoalescedReady();
static bool revokeAtHash=false;
static BOOL fixtureCryptHashData(HCRYPTHASH hash,const BYTE* bytes,DWORD count,DWORD flags){
    const auto ok=::CryptHashData(hash,bytes,count,flags);
    if(revokeAtHash){revokeAtHash=false;fixtureCoalescedReady();}
    return ok;
}
#define CryptHashData fixtureCryptHashData
//__PRODUCTION_SHA256__
#undef CryptHashData
static std::wstring app_data_dir() { return dataRoot.wstring(); }
static std::wstring fixtureExe,POWER_CONTROL_DIR;
static json fixtureRecoveryJournal=json::object();
static std::atomic<unsigned> stateJournalReads{0};
static json fixtureRecoveryRead(const std::wstring& exe,const std::wstring& pc){
    ++stateJournalReads;
    if(ymcc::updaterecovery::normalized(exe)!=ymcc::updaterecovery::normalized(fixtureExe)||
       ymcc::updaterecovery::normalized(pc)!=ymcc::updaterecovery::normalized(POWER_CONTROL_DIR))
        throw std::runtime_error("FIXTURE_RECOVERY_CONTEXT_ESCAPED");
    return fixtureRecoveryJournal;
}
//__PRODUCTION_VERSION_ADMISSION__
static bool belowRoot(const fspath::path& path) {
    const auto relative = path.lexically_relative(fixtureRoot);
    return !relative.empty() && !relative.is_absolute() && *relative.begin() != "..";
}
static void writeText(const fspath::path& path, const std::string& bytes) {
    check(belowRoot(path), "fixture write remains within its unique output root");
    fspath::create_directories(path.parent_path()); std::ofstream file(path, std::ios::binary); file << bytes;
    if (!file) throw std::runtime_error("FIXTURE_FILE_WRITE_FAILED");
}
static std::string readText(const fspath::path& path) { std::ifstream file(path, std::ios::binary); return {std::istreambuf_iterator<char>(file), {}}; }

static ymcc::sleeppower::SharedPowerV1 fixturePower;
static std::mutex fixturePowerMutex;
static ymcc::sleeppower::RevocationMirrors fixturePowerRevocations;
static void fixtureCoalescedReady(){
    {std::lock_guard lock(fixturePowerMutex);++fixturePower.suspendSerial;++fixturePower.publicationRevision;}
    fixturePowerRevocations.revoke();
}
static void resetFixturePower(){fixturePower={};fixturePower.generation=61;fixturePower.publicationRevision=1;fixturePower.observedNotificationSequence=3;fixturePower.flags=3;}
static int __cdecl readSharedSystemPower(ymcc::sleeppower::SharedPowerV1* out,uint32_t size){if(size<sizeof(fixturePower))return 0;std::lock_guard lock(fixturePowerMutex);*out=fixturePower;return 1;}
[[maybe_unused]] static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& out){return ymcc::sleeppower::capturePower(readSharedSystemPower,out);}
[[maybe_unused]] static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& value){return ymcc::sleeppower::powerCurrent(readSharedSystemPower,value);}
[[maybe_unused]] static auto observeSharedPowerRevocation(const ymcc::sleeppower::SharedPowerV1& value){return fixturePowerRevocations.observe(readSharedSystemPower,value);}
//__PRODUCTION_POLICY_PERMIT__
static json fixturePolicyWrite(json args){
    args["powerScope"]=json::array({fixturePower.generation,fixturePower.suspendSerial,fixturePower.observedNotificationSequence});
    args["powerPublicationRevision"]=fixturePower.publicationRevision;
    return args;
}
static json fixtureTarget(const json& args){return fixturePolicyWrite({{"version",args.at("version")},{"sha256",args.at("sha256")}});}
static json fixtureIdleActivity(){return {{"known",true},{"idle",true},
    {"power",json::array({fixturePower.generation,fixturePower.suspendSerial,fixturePower.observedNotificationSequence})}};}
static bool ioShortWrite=false,ioFailFlush=false,ioFailPublish=false,ioCorruptAfterPublish=false,ioSuspendAtFlush=false;
static bool revokePolicyAfterPublish=false, revokePolicyAtBoot=false;
static std::atomic<unsigned> policyReads{0},policyBootReads{0},policyProgressReads{0};
static BOOL fixtureAtomicWrite(HANDLE file,LPCVOID data,DWORD count,LPDWORD written,LPOVERLAPPED over){return ::WriteFile(file,data,ioShortWrite&&count>1?count/2:count,written,over);}
static BOOL fixtureAtomicFlush(HANDLE file){if(ioFailFlush){SetLastError(ERROR_WRITE_FAULT);return FALSE;}const auto result=::FlushFileBuffers(file);if(ioSuspendAtFlush){ioSuspendAtFlush=false;++fixturePower.suspendSerial;++fixturePower.publicationRevision;}return result;}
static BOOL fixtureAtomicMove(LPCWSTR from,LPCWSTR to,DWORD flags){check(belowRoot(from)&&belowRoot(to),"atomic move remains in owned root");if(ioFailPublish){SetLastError(ERROR_ACCESS_DENIED);return FALSE;}const auto result=::MoveFileExW(from,to,flags);if(result&&ioCorruptAfterPublish)writeText(to,"{external-publication-corruption");if(result&&revokePolicyAfterPublish){revokePolicyAfterPublish=false;fixturePowerRevocations.revoke();}return result;}
static BOOL fixtureAtomicReplace(LPCWSTR to,LPCWSTR from,LPCWSTR backup,DWORD flags,LPVOID exclude,LPVOID reserved){check(belowRoot(from)&&belowRoot(to),"atomic replacement remains in owned root");if(ioFailPublish){SetLastError(ERROR_ACCESS_DENIED);return FALSE;}return ::ReplaceFileW(to,from,backup,flags,exclude,reserved);}
#define WriteFile fixtureAtomicWrite
#define FlushFileBuffers fixtureAtomicFlush
#define MoveFileExW fixtureAtomicMove
#define ReplaceFileW fixtureAtomicReplace
//__PRODUCTION_ATOMIC_WRITER__
#undef WriteFile
#undef FlushFileBuffers
#undef MoveFileExW
#undef ReplaceFileW
static bool fixtureDownloadAtomicFlags(const std::wstring& path,const std::string& text,bool durable,
    const std::function<void()>& prepare={},const std::function<bool()>& current={}) {
    ++metadataWrites;
    if (failMetadataWrite > 0 && metadataWrites == failMetadataWrite) return false;
    check(belowRoot(path),"actual atomic writer path belongs to fixture");
    return fixtureAtomicFlags(path,text,durable,prepare,current);
}
static bool sgWriteFileAtomic(const std::wstring& path, const std::string& text) {return fixtureDownloadAtomicFlags(path,text,true);}
static std::string sgReadFile(const std::wstring& path) { return readText(path); }
static std::mutex fixtureProgressMutex;
static void updateProgressPost(const json& record,const std::function<bool()>& current={}) { const std::lock_guard lock(fixtureProgressMutex);if(!current||current())progressEvents.push_back(record); }
namespace ymcc::dedicatedmemory { static std::string bootIdentity() { ++policyBootReads;if(revokePolicyAtBoot)fixturePowerRevocations.revoke();return "fixture-boot-A"; } }
static json updateProgressRead() { ++policyProgressReads;return progressEvents.empty() ? json::object() : progressEvents.back(); }
static std::mutex g_updateProgressMtx;
static json g_updateProgress=json::object();
static std::wstring updateProgressPath(){return app_data_dir()+L"\\update\\update-progress.json";}
static std::wstring updateTransactionStatePath(){return app_data_dir()+L"\\update\\update-state.json";}
static HWND g_hwnd=nullptr;
static constexpr UINT WM_UPDATE_PROGRESS=WM_USER+17;
using IpcFn=std::function<json(const json&)>;
static std::atomic<bool> g_exitRequested{false};
static std::atomic<unsigned> stateFileReads{0};
static unsigned revokeStateAfterFile=0;
static auto countUpdateStateFileRead(const std::wstring& path,std::size_t maximum) {
    const auto count=++stateFileReads;
    auto result=ymcc::updateconfig::read(path,maximum);
    if(revokeStateAfterFile==count)fixturePowerRevocations.revoke();
    return result;
}
//__PRODUCTION_CONFIG_WRITER__
static thread_local json fixturePriorFailures;
static void appendNativeLifecycleLog(const char* event,const json& fields);
//__PRODUCTION_CONFIG_READERS__

#define sgWriteFileAtomicFlags fixtureDownloadAtomicFlags
static auto countPredownloadPolicyRead(const std::wstring& path,std::size_t maximum) {
    ++policyReads;return ymcc::updateconfig::read(path,maximum);
}
static json fixtureTransaction=json::object();
static std::atomic<unsigned> cacheStateReads{0};
static bool revokeCacheAtStateRead=false;
static json updateStateReadWithTransaction(){
    ++cacheStateReads;
    if(revokeCacheAtStateRead)fixturePowerRevocations.revoke();
    return fixtureTransaction.empty()?(progressEvents.empty()?json::object():progressEvents.back()):fixtureTransaction;
}
//__PRODUCTION_PREDOWNLOAD_POLICY__
#undef sgWriteFileAtomicFlags
static std::map<std::string,IpcFn> policyHandlers;
static struct { bool isolated=false; } g_aiFanMockSession;
static unsigned g_aiIsolationDenied=0;
static bool aiIsolatedIpcAllowed(const std::string&,const json&) { return false; }
//__PRODUCTION_ISOLATION_GUARD__
static void ipc_on(const std::string& name,IpcFn handler) { policyHandlers[name]=ipc_withIsolationGuard(name,std::move(handler)); }
static IpcFn queuePolicyWrite(const std::string& cmd,const json& args) {
    check(isUpdatePredownloadPolicyWrite(cmd),"unknown predownload write");
    return ipc_withIsolationGuard(cmd,bindUpdatePredownloadPolicyWrite(cmd,args));
}
static IpcFn fixturePolicyWriteHandler(const std::string& cmd) {
    return [cmd](const json& args){return queuePolicyWrite(cmd,args)(args);};
}
static IpcFn queueCacheClear(const json& args){return ipc_withIsolationGuard("app.clearUpdateCache",bindUpdateCacheClear(args));}
static IpcFn queueUpdateState(const json& args=fixturePolicyWrite(json::object())){
    return ipc_withIsolationGuard("app.updateState",bindUpdateStateRead(args));
}
static json fixtureClearCache(const json& args){return queueCacheClear(args)(args);}
static void traceLogTry(const char*, ...) noexcept {}
static json fixtureLastManifest,fixtureManifestStart;
static thread_local json fixtureRejections,fixtureInstallRefusals;
static thread_local json fixtureTransferEnd;
static thread_local json fixtureTransferRows; // opt-in per caller thread; not the production file writer
static void appendNativeLifecycleLog(const char* event,const json& fields){
    if(std::string_view(event)=="update-prior-install-observed"&&fixturePriorFailures.is_array())
        fixturePriorFailures.push_back(fields);
    if(std::string_view(event)=="update-install-rejected"&&fixtureInstallRefusals.is_array())
        fixtureInstallRefusals.push_back(fields);
    if(std::string_view(event)=="update-download-rejected"&&fixtureRejections.is_array())
        fixtureRejections.push_back(fields);
    if(std::string_view(event)=="update-transfer"){
        if(fields.contains("cacheOnly"))fixtureTransferEnd=fields;
        if(fixtureTransferRows.is_array())fixtureTransferRows.push_back(fields);
    }
    if(std::string_view(event)=="update-manifest-start")fixtureManifestStart=fields;
    if(std::string_view(event)=="update-manifest")fixtureLastManifest=fields;
}
//__PRODUCTION_MANIFEST_TRANSPORT__
//__PRODUCTION_MANIFEST_BINDER__
static IpcFn queueManifest(const json& args){return ipc_withIsolationGuard("app.checkUpdate",bindUpdateManifestCheck(args));}
static json runManifest(const json& args){const auto stamped=fixturePolicyWrite(args);return queueManifest(stamped)(stamped);}
static void fixtureRegisterPredownload() {
//__PRODUCTION_PREDOWNLOAD_REGISTRATION__
//__PRODUCTION_MANIFEST_REGISTRATION__
//__PRODUCTION_CACHE_REGISTRATION__
}
#define sgWriteFileAtomicFlags fixtureDownloadAtomicFlags
static thread_local std::vector<uint64_t>* observedDownloadHashes = nullptr;
static std::string fixtureDownloadHash(const std::wstring& path, const std::function<bool()>& stop) {
    if (observedDownloadHashes) observedDownloadHashes->push_back(fspath::file_size(path));
    return sha256FileCancellable(path, stop);
}
#define sha256FileCancellable fixtureDownloadHash
//__PRODUCTION_UPDATE_HANDLER__
#undef sha256FileCancellable
#undef sgWriteFileAtomicFlags
static auto queueDownload(const json& args) {
    return [fn=ipc_withIsolationGuard("app.downloadUpdate",bindUpdateDownload(args)),args]{return fn(args);};
}
static json fixtureDownloadUpdate(const json& args){return queueDownload(fixturePolicyWrite(args))();}
//__PRODUCTION_INSTALL_ADMISSION__
        // Stop before module or installer operations.
        return true;
    };
}
static auto queueInstall(const json& args){
    return [fn=ipc_withIsolationGuard("app.installUpdate",bindUpdateInstall(args)),args]{return fn(args);};
}
[[maybe_unused]] static void fixtureInstallAdmission(const json& a){(void)queueInstall(a)();}
static void fixtureInstallLaunchGate(const PowerPolicyWriteScope& power, int& cleaned, int& launched){
    ymcc::update_stage::PrelaunchCleanup prelaunch([&]() noexcept { ++cleaned; });
    constexpr auto powerExpired="UPDATE_INSTALL_POWER_EXPIRED";
    constexpr auto powerInterrupted="fixture interrupted";
    const auto installCurrent=[&]{return !g_exitRequested.load(std::memory_order_acquire)&&power.publicationCurrent();};
    const auto failPreparedInstall=[&](const char* error,const char*){prelaunch.run();throw std::runtime_error(error);};
//__PRODUCTION_INSTALL_LAUNCH_GATE__
    (void)process;
    ++launched; // Inert process port; successful launch transfers cleanup ownership.
    prelaunch.handoff();
}
static void reset(const std::string& name, std::vector<Scenario> responses) {
    g_officialUpdateOffer.store(nullptr);
    resetFixturePower();ioSuspendAtFlush=false;
    dataRoot = fixtureRoot / name; fspath::create_directories(dataRoot / "update");
    POWER_CONTROL_DIR=(dataRoot/"PowerControl").wstring();fixtureRecoveryJournal=json::object();
    scenarios = std::move(responses); requestCount = cursor = 0; requestHeaders.clear(); requestHosts.clear(); progressEvents.clear(); fixtureClosedHandles=0;
    g_poolCancel = false;setUpdateBackgroundIdle(&fixturePower);g_updateGameDetected=false;
#ifdef YMCC_MANIFEST_LOOPBACK
    g_updateGameObservationTick=GetTickCount64();
#else
    g_updateGameObservationTick=fixtureTick.load();
#endif
    metadataWrites = failMetadataWrite = 0;
    policyReads=policyBootReads=policyProgressReads=g_aiIsolationDenied=0;
    cacheStateReads=0;revokeCacheAtStateRead=false;
    stateFileReads=stateJournalReads=revokeStateAfterFile=0;
    g_exitRequested=false;g_aiFanMockSession.isolated=false;
    revokePolicyAfterPublish=revokePolicyAtBoot=false;
}
static Scenario full(const std::string& body, const std::string& etag = "\"A\"") {
    Scenario s; s.body = body; s.headers = {{WINHTTP_QUERY_CONTENT_LENGTH,std::to_string(body.size())},{WINHTTP_QUERY_ETAG,etag}}; return s;
}
static Scenario partial(size_t offset, const std::string& whole, const std::string& etag = "\"A\"") {
    auto s = full(whole.substr(offset), etag); s.status = 206;
    s.headers[WINHTTP_QUERY_CONTENT_RANGE] = "bytes " + std::to_string(offset) + '-' + std::to_string(whole.size()-1) + '/' + std::to_string(whole.size()); return s;
}

static int updaterConfigStorm(const std::string& selected = {}) {
    json rows=json::array();const auto test=[&](const std::string& name,const std::function<void()>& run){if(!selected.empty()&&name!=selected)return;try{run();rows.push_back({{"name",name},{"ok",true}});}catch(const std::exception& e){rows.push_back({{"name",name},{"ok",false},{"error",e.what()}});}};
    const auto putPolicy=[&](const std::string& raw){writeText(updatePredownloadPolicyPath(),raw);};
    const auto policyFile=[&](){return readText(updatePredownloadPolicyPath());};
    for(const auto& raw:std::vector<std::string>{"", "{broken", "[]", "null", std::string(65537,'x')})test("invalid policy uses new defaults with diagnostic "+std::to_string(rows.size()),[&]{reset("storm-policy-"+std::to_string(rows.size()),{});putPolicy(raw);const auto policy=updatePredownloadPolicyRead();check(policy.is_object()&&policy.at("enabled")==true&&policy.contains("configReadError")&&policyFile()==raw,"bad policy authorized automatic work or changed original");});
    const json valid={{"schemaVersion",1},{"enabled",false},{"failureCount",2},{"nextCheckAt",42},{"lastNotifiedBoot","fixture-boot-A"}};
    for(const auto& field:std::vector<std::pair<std::string,std::vector<json>>>{{"schemaVersion",{1.0,true,2,"1",nullptr}},{"enabled",{1,"true",nullptr}},{"failureCount",{-1,1.5,true,18446744073709551615ULL}},{"nextCheckAt",{-1,2.5,"10",18446744073709551615ULL}},{"lastNotifiedBoot",{false,json::array(),std::string(256,'x')}}})for(const auto& wrong:field.second)test("policy bad "+field.first+"="+wrong.dump(),[&]{reset("storm-policy-"+std::to_string(rows.size()),{});auto document=valid;document[field.first]=wrong;const auto raw=document.dump();putPolicy(raw);const auto policy=updatePredownloadPolicyRead();check(policy.at("enabled")==(field.first=="enabled")&&policy.value("failureCount",0)==0&&policy.contains("configReadError")&&policyFile()==raw,"invalid policy lost explicit opt-out, retained a stale schedule or mutated original");});
    test("obsolete target must not undo explicit background off",[&]{
        reset("storm-old-off",{});
        auto saved=valid;
        saved["targetVersion"]="0.0.37";
        saved["nextCheckAt"]=INT64_MAX;
        putPolicy(saved.dump());
        const auto read=updatePredownloadPolicyRead();
        check(read.at("enabled")==false && !read.contains("targetVersion") &&
              read.at("nextCheckAt")==0 && read.contains("configReadError") &&
              policyFile()==saved.dump(),"stale target reopened background or retained a stale veto");
    });
    test("duplicate policy cannot supply persisted authority",[&]{reset("storm-policy-duplicate",{});const auto raw="{\"schemaVersion\":1,\"enabled\":false,\"enabled\":true}";putPolicy(raw);const auto policy=updatePredownloadPolicyRead();check(policy.contains("configReadError")&&policy.at("failureCount")==0&&policyFile()==raw,"duplicate enabled value authorized background");});
    test("policy unknown field survives save",[&]{reset("storm-policy-unknown",{});auto document=valid;document["opaque"]={{"note","preserve"}};putPolicy(document.dump());auto policy=updatePredownloadPolicyRead();policy["enabled"]=true;updatePredownloadPolicyWrite(policy);const auto actual=json::parse(policyFile());check(actual.contains("opaque")&&actual["opaque"]==document["opaque"],"saving policy erased unknown properties");});
    test("full legacy annotations cannot block a new target",[&]{
        reset("storm-policy-capacity",{});
        json old={{"schemaVersion",1},{"enabled",false},{"opaque",""}};
        old["opaque"]=std::string(65530-old.dump().size(),'x');
        putPolicy(old.dump());
        auto next=updatePredownloadPolicyRead();
        check(next.contains("opaque") && next.at("enabled")==false,"large valid policy not admitted");
        next["targetVersion"]="9.9.9";next["targetSha256"]=std::string(64,'a');
        check(updatePredownloadPolicyWrite(next),"large legacy policy blocked target write");
        const auto saved=updatePredownloadPolicyRead();
        check(saved.at("enabled")==false && saved.at("targetVersion")=="9.9.9" &&
              saved.at("targetSha256")==next.at("targetSha256") && policyFile().size()<=65536,
              "compact policy lost opt-out or target");
    });
    test("obsolete future pause cannot permanently veto native download",[&]{
        reset("storm-future-pause",{});auto saved=valid;saved["nextCheckAt"]=INT64_MAX;saved["cacheQuietUntil"]=INT64_MAX;putPolicy(saved.dump());
        const auto recovered=updatePredownloadPolicyRead();check(recovered.at("enabled")==false&&recovered.at("nextCheckAt")==0&&recovered.at("cacheQuietUntil")==0&&recovered.contains("configReadError"),"far future pause retained native veto or bypassed explicit OFF");
        auto ordinary=valid;const auto now=static_cast<int64_t>(time(nullptr))*1000;
        ordinary["cacheQuietUntil"]=now+60000;ordinary["nextCheckAt"]=now+300000;putPolicy(ordinary.dump());
        const auto kept=updatePredownloadPolicyRead();check(kept.at("cacheQuietUntil")==ordinary.at("cacheQuietUntil")&&kept.at("nextCheckAt")==ordinary.at("nextCheckAt")&&!kept.contains("configReadError"),"current bounded user pause was dropped");
    });
    test("future disposable policy cannot block replacement",[&]{reset("storm-policy-future",{});auto document=valid;document["schemaVersion"]=99;putPolicy(document.dump());auto policy=updatePredownloadPolicyRead();policy["enabled"]=true;updatePredownloadPolicyWrite(policy);check(updatePredownloadPolicyRead().at("enabled")==true&&json::parse(policyFile()).at("schemaVersion")==1,"future old policy blocked a valid replacement");});
    test("source read sharing fault returns inactive then retry",[&]{reset("storm-policy-lock",{});putPolicy(valid.dump());HANDLE held=CreateFileW(updatePredownloadPolicyPath().c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);check(held!=INVALID_HANDLE_VALUE,"fixture lock setup");bool safe=false;try{const auto policy=updatePredownloadPolicyRead();safe=policy.at("enabled")==false;}catch(...){safe=false;}CloseHandle(held);check(safe,"read fault throws or opens background");check(updatePredownloadPolicyRead().at("failureCount")==2,"released fault does not reload current policy");});
    test("background activity across late notification",[&]{
        const std::string payload="background-package";
        reset("storm-background-notice",{full(payload)});
        fixtureRegisterPredownload();
        const auto& activity=policyHandlers.at("app.updatePredownloadActivity");
        const auto idle=fixtureIdleActivity();
        check(activity(idle)==true,"current idle observation was rejected");
        const auto version=std::to_string(APP_VER_MAJOR+1)+".0.0";
        const auto expected=fixtureRoot/"background-notice-expected.bin";
        writeText(expected,payload);
        const json args={{"version",version},{"sha256",sha256File(expected.wstring())},
            {"url",ymcc::update_download::packageUrl(version)},{"background",true},{"operationId","background-notice"}};
        const auto beforeNotice=queueDownload(fixturePolicyWrite(args));
        ++fixturePower.observedNotificationSequence;
        ++fixturePower.publicationRevision;
        bool retired=false;
        try{beforeNotice();}catch(const std::runtime_error& e){retired=std::string_view(e.what())=="Background download paused for power transition";}
        check(retired&&requestCount==0,"queued download used an obsolete notification stamp");
        check(activity(idle)==false&&updateBackgroundAdmitted(fixturePower),"late activity changed the settled idle observation in the same suspend serial");
        fixtureCoalescedReady();
        bool blocked=false;
        try{fixtureDownloadUpdate(args);}catch(const std::runtime_error& e){blocked=std::string_view(e.what())=="Background update paused for game activity";}
        check(blocked&&requestCount==0,"new suspend serial inherited the old idle observation");
        const auto nextIdle = fixtureIdleActivity();
        check(activity(nextIdle)==true,"current idle could not reopen background admission");
        {
            ymcc::update_download::Control::Lease lease(g_updateDownloadControl,"successor-transfer",true);
            auto oldPause = idle;
            oldPause["idle"] = false;
            activity(oldPause);
            check(updateBackgroundAdmitted(fixturePower)&&!g_updateDownloadControl.cancelled("successor-transfer"),
                "late pause revoked the successor background transfer");
            activity({{"known",false},{"idle",false}});
            check(updateBackgroundAdmitted(fixturePower)&&!g_updateDownloadControl.cancelled("successor-transfer"),
                "unbound pause revoked the successor background transfer");
            auto currentPause = nextIdle;
            currentPause["idle"] = false;
            check(activity(currentPause)==true&&!updateBackgroundAdmitted(fixturePower)&&g_updateDownloadControl.cancelled("successor-transfer"),
                "matching pause did not retire the background transfer");
        }
        check(activity(nextIdle)==true,"fresh idle could not reopen admission after matching pause");
        auto rejectedIdle = nextIdle;
        ++fixturePower.observedNotificationSequence;
        rejectedIdle["power"][2] = fixturePower.observedNotificationSequence;
        ++fixturePower.observedNotificationSequence;
        check(activity(rejectedIdle)==false,"late successor idle should be rejected");
        rejectedIdle["idle"] = false;
        check(activity(rejectedIdle)==true&&!updateBackgroundAdmitted(fixturePower),
            "retiring a rejected submission must retire the older idle scope still being used");
        check(activity(fixtureIdleActivity())==true,"fresh idle should recover from retirement of older admission");
        fixtureDownloadUpdate(args);
        check(requestCount==1&&readText(dataRoot/"update/package.zip")==payload,"fresh idle failed to recover the background transfer");
    });
    test("successor power scope before atomic publication",[&]{
        reset("storm-successor-power",{});fixtureRegisterPredownload();
        auto policy=valid;policy["enabled"]=true;putPolicy(policy.dump());const auto before=policyFile();
        const auto save=fixturePolicyWriteHandler("app.updatePredownloadTarget");
        const json args={{"version",std::to_string(APP_VER_MAJOR+1)+".0.0"},{"sha256",std::string(64,'a')}};
        const auto queued=fixtureTarget(args);const auto pending=queuePolicyWrite("app.updatePredownloadTarget",queued);
        fixtureCoalescedReady();
        check(pending(queued)==false&&policyFile()==before,"queued successor from previous suspend serial changed the durable policy");
        check(save(args)==false&&policyFile()==before,"successor without complete public scope was admitted");
        ioSuspendAtFlush=true;const auto writing=fixtureTarget(args);
        check(save(writing)==false&&!ioSuspendAtFlush&&policyFile()==before,"successor revoked after flush replaced the previous policy");
        for(const auto& entry:fspath::directory_iterator(dataRoot/"update"))
            check(entry.path().filename()=="predownload-policy.json","revoked successor retained a temporary image");
        const auto oldPublication=fixtureTarget(args);++fixturePower.publicationRevision;
        check(save(oldPublication)==false&&policyFile()==before,"same-scope newer publication renewed a queued successor");
        check(save(fixtureTarget(args))==true&&updatePredownloadPolicyRead().at("targetVersion")==args.at("version"),"current successor could not persist after revocation");
    });
    for(const auto* name:{"app.updatePredownloadTarget","app.updatePredownloadSet","app.updatePredownloadSchedule","app.updatePredownloadNotified"}){
        const std::string cmd=name;
        test("queue revoke "+cmd.substr(4),[&]{
            reset(cmd,{});fixtureRegisterPredownload();
            auto baseline=valid;baseline["enabled"]=true;baseline.erase("lastNotifiedBoot");putPolicy(baseline.dump());
            const auto before=policyFile();
            const std::string version=std::to_string(APP_VER_MAJOR+1)+".0.0",sha(64,'a');
            const auto bare=json{{"version",version},{"sha256",sha},{"enabled",false},{"failureCount",3},{"nextCheckAt",0},{"bootId","fixture-boot-A"}};
            const auto args=fixturePolicyWrite(bare);
            progressEvents.push_back({{"phase","downloaded"},{"version",version},{"sha256",sha}});
            ymcc::update_download::Control::Lease lease(g_updateDownloadControl,"queue-policy-download",true);
            const bool toggle=cmd=="app.updatePredownloadSet";
            const auto runRejected=[&](const IpcFn& run){
                try{const auto result=run(args);return !toggle&&result==false;}
                catch(const PowerWriteAdmissionRejected&){return toggle;}
            };
            const auto untouched=[&]{return !policyReads&&!policyBootReads&&!policyProgressReads&&!metadataWrites&&
                policyFile()==before&&progressEvents.size()==1&&!g_updateDownloadControl.cancelled("queue-policy-download");};
            const auto queued=queuePolicyWrite(cmd,args);
            fixturePowerRevocations.revoke();
            check(runRejected(queued)&&untouched(),"same-stamp revocation allowed queued work");
            check(runRejected(policyHandlers.at(cmd))&&runRejected(queuePolicyWrite(cmd,bare))&&untouched(),"unbound or unstamped write reached policy work");
            const auto fresh=queuePolicyWrite(cmd,args);
            g_exitRequested=true;
            check(runRejected(fresh)&&untouched(),"exit allowed queued work");
            g_exitRequested=false;g_aiFanMockSession.isolated=true;
            bool isolation=false;try{(void)fresh(args);}catch(const std::exception& e){isolation=std::string(e.what())=="AI_ISOLATED_OPERATION_DENIED:"+cmd;}
            check(isolation&&g_aiIsolationDenied==1&&untouched(),"IPC isolation did not fence work");
            g_aiFanMockSession.isolated=false;
            ioSuspendAtFlush=true;
            check(runRejected(fresh)&&!ioSuspendAtFlush&&policyFile()==before&&!g_updateDownloadControl.cancelled("queue-policy-download"),"precommit revocation replaced policy or cancelled download");
            const auto newArgs=fixturePolicyWrite(bare);
            const auto next=queuePolicyWrite(cmd,newArgs);
            if(cmd=="app.updatePredownloadNotified"){
                const auto reads=policyReads.load(), progress=policyProgressReads.load();
                revokePolicyAtBoot=true;
                check(next(newArgs)==false&&policyReads==reads&&policyProgressReads==progress,"retired boot read started progress or policy read");
                revokePolicyAtBoot=false;
            }
            if(toggle){
                revokePolicyAfterPublish=true;
                bool retired=false;try{(void)queuePolicyWrite(cmd,newArgs)(newArgs);}catch(const PowerWriteAdmissionRejected&){retired=true;}
                check(retired&&!revokePolicyAfterPublish&&json::parse(policyFile()).at("enabled")==false&&
                    !g_updateDownloadControl.cancelled("queue-policy-download"),"retirement after publication undid commit or cancelled download");
            }
            const auto result=queuePolicyWrite(cmd,newArgs)(newArgs);
            const auto actual=json::parse(policyFile());
            if(toggle)check(result.at("enabled")==false&&g_updateDownloadControl.cancelled("queue-policy-download"),"fresh disable did not return policy and cancel its background owner");
            else check(result==true,"fresh write was rejected");
            if(cmd=="app.updatePredownloadTarget")check(actual.at("targetVersion")==version&&actual.at("targetSha256")==sha,"fresh target not persisted");
            if(cmd=="app.updatePredownloadSchedule")check(actual.at("failureCount")==3,"fresh schedule not persisted");
            if(cmd=="app.updatePredownloadNotified")check(actual.at("lastNotifiedBoot")=="fixture-boot-A","fresh boot receipt not persisted");
            for(const auto& entry:fspath::directory_iterator(dataRoot/"update"))
                check(entry.path().filename()=="predownload-policy.json","temporary policy image survived");
        });
    }
    test("update state queue revocation",[&]{
        reset("queue-update-state",{});fixtureRegisterPredownload();g_updateProgress=json::object();
        writeText(updateProgressPath(),json{{"phase","downloading"},{"stage","download"},{"operationId","current"},{"version","0.0.99"}}.dump());
        const auto args=json::object();
        const auto expired=[&](const IpcFn& run){
            try{(void)run(args);}catch(const PowerWriteAdmissionRejected& e){return std::string_view(e.what())=="UPDATE_STATE_POWER_EXPIRED";}
            return false;
        };
        const auto oldIngress=fixturePolicyWrite(args);
        ++fixturePower.publicationRevision;
        const auto ingressExpired=[&](const json& input){
            try{(void)queueUpdateState(input);}
            catch(const PowerWriteAdmissionRejected& e){return std::string_view(e.what())=="UPDATE_STATE_POWER_EXPIRED";}
            return false;
        };
        check(ingressExpired(args)&&ingressExpired(oldIngress)&&stateFileReads==0&&stateJournalReads==0,
              "missing or stale original renderer state cannot start a Native read");
        const auto queued=queueUpdateState();
        fixturePowerRevocations.revoke();
        check(expired(queued)&&stateFileReads==0&&stateJournalReads==0,"same-stamp revocation allowed queued update state read");
        check(expired(policyHandlers.at("app.updateState"))&&stateFileReads==0,"unbound update state read reached disk");
        const auto live=queueUpdateState();
        g_exitRequested=true;
        check(expired(live)&&stateFileReads==0,"exit allowed queued update state read");
        g_exitRequested=false;g_aiFanMockSession.isolated=true;
        bool isolated=false;try{(void)live(args);}catch(const std::exception& e){isolated=std::string_view(e.what())=="AI_ISOLATED_OPERATION_DENIED:app.updateState";}
        check(isolated&&stateFileReads==0,"isolation allowed queued update state read");
        g_aiFanMockSession.isolated=false;
        revokeStateAfterFile=1;
        check(expired(live)&&stateFileReads==1&&stateJournalReads==0,"retired progress read started transaction or protected journal read");
        revokeStateAfterFile=3;
        check(expired(queueUpdateState())&&stateFileReads==3&&stateJournalReads==0,"retired transaction read started protected journal read");
        const auto fresh=queueUpdateState();
        ++fixturePower.publicationRevision;
        check(fresh(args).at("operationId")=="current"&&stateFileReads==5&&stateJournalReads==1,"metadata-only publication retired a current observation");
        const auto transfer=fresh({{"downloadOperationId","current"}});
        check(transfer.at("operationId")=="current"&&!transfer.contains("repairAuthorized")&&stateFileReads==6&&stateJournalReads==1,"scoped transfer read widened to installer recovery");
    });
    test("cache clear queue revocation",[&]{
        reset("queue-cache-clear",{});fixtureRegisterPredownload();putPolicy(valid.dump());
        const auto package=dataRoot/"update"/"package.zip";
        const auto before=policyFile();writeText(package,"cache-payload");
        const auto args=fixturePolicyWrite({{"operationId","queue-cache-clear"}});
        const auto untouched=[&]{return cacheStateReads==0&&policyReads==0&&metadataWrites==0&&progressEvents.empty()&&
            readText(package)=="cache-payload"&&policyFile()==before;};
        const auto interrupted=[](const json& result){return result.value("powerInterrupted",false)&&result.at("bytesFreed")==0;};
        const auto queued=queueCacheClear(args);
        fixturePowerRevocations.revoke();
        check(interrupted(queued(args))&&untouched(),"same-stamp revocation allowed queued cache cleanup");
        check(interrupted(policyHandlers.at("app.clearUpdateCache")(args))&&untouched(),"unbound cache cleanup reached policy work");
        const auto fresh=queueCacheClear(args);
        g_exitRequested=true;
        check(interrupted(fresh(args))&&untouched(),"exit allowed queued cache cleanup");
        g_exitRequested=false;g_aiFanMockSession.isolated=true;
        bool isolation=false;try{(void)fresh(args);}catch(const std::exception& e){isolation=std::string(e.what())=="AI_ISOLATED_OPERATION_DENIED:app.clearUpdateCache";}
        check(isolation&&untouched(),"isolation allowed cache cleanup");
        g_aiFanMockSession.isolated=false;revokeCacheAtStateRead=true;
        fixtureTransaction={{"stage","install"},{"phase","interrupted"}};
        check(interrupted(fresh(args))&&cacheStateReads==1&&policyReads==0&&metadataWrites==0&&progressEvents.empty()&&
            readText(package)=="cache-payload"&&policyFile()==before,"revoked transaction read allowed stale busy or cache cleanup");
        revokeCacheAtStateRead=false;fixtureTransaction=json::object();
        const auto result=fixtureClearCache(args);
        check(result.at("ok")==true&&result.at("bytesFreed")==13&&!fspath::exists(package)&&cacheStateReads==2&&
            progressEvents.size()==1,"fresh permit did not clear cache and publish progress");
    });
    test("install publication admission and final launch gate",[&]{
        reset("storm-install-power",{});
        const json args={{"operationId","install-power"},{"version",std::to_string(APP_VER_MAJOR+1)+".0.0"},{"sha256",std::string(64,'a')}};
        const auto original=fixturePolicyWrite(args);
        fixtureRegisterPredownload();
        const auto queued=queueInstall(original);
        fixturePowerRevocations.revoke();
        const auto expired=[](const auto& run){try{(void)run();}catch(const PowerWriteAdmissionRejected& e){return std::string_view(e.what())=="UPDATE_INSTALL_POWER_EXPIRED";}return false;};
        check(expired(queued)&&stateJournalReads==0&&progressEvents.empty(),"same-stamp revocation allowed queued install admission");
        check(expired([&]{return policyHandlers.at("app.installUpdate")(original);}),"unbound install passed admission");
        const auto exitQueued=queueInstall(original);
        g_exitRequested=true;
        check(expired(exitQueued)&&progressEvents.empty(),"exit allowed queued install admission");
        g_exitRequested=false;
        fixtureInstallAdmission(original);
        const PowerPolicyWriteScope beforeMetadata(original);
        ++fixturePower.publicationRevision;
        const auto denied=[](const json& request){try{fixtureInstallAdmission(request);}catch(const PowerWriteAdmissionRejected&){return true;}return false;};
        check(denied(original)&&denied(args),"queued or unstamped install passed Native admission");
        int cleaned=0,launched=0;
        const auto launchDenied=[&](const auto& permit){try{fixtureInstallLaunchGate(permit,cleaned,launched);}catch(const std::exception& e){return std::string(e.what())=="UPDATE_INSTALL_POWER_EXPIRED";}return false;};
        check(launchDenied(beforeMetadata)&&cleaned==1&&launched==0,"late metadata publication launched helper or failed to clean stage once");
        const PowerPolicyWriteScope beforeSuspend(fixturePolicyWrite(args));
        fixtureCoalescedReady();
        check(launchDenied(beforeSuspend)&&cleaned==2&&launched==0,"recovered Ready reauthorized the staged install");
        const PowerPolicyWriteScope beforeRevocation(fixturePolicyWrite(args));
        fixturePowerRevocations.revoke();
        check(launchDenied(beforeRevocation)&&cleaned==3&&launched==0,"same-stamp revocation allowed staged launch");
        fixtureInstallLaunchGate(PowerPolicyWriteScope(fixturePolicyWrite(args)),cleaned,launched);
        check(cleaned==3&&launched==1,"fresh launch did not transfer cleanup ownership");
    });
    const auto progressFile=[&](const json& document){writeText(updateProgressPath(),document.dump());g_updateProgress=json::object();};
    test("uncommitted started marker is never completion",[&]{reset("storm-started",{});fixtureRecoveryJournal=json::object();progressFile({{"phase","installing"},{"stage","install"},{"version","0.0.99"}});writeText(updateTransactionStatePath(),"{\"phase\":\"started\",\"pid\":1}");const auto value=fixtureActualStateRead();check(value.value("phase",std::string())!="completed","started marker became completed without commit proof");});
    test("writable committed state is not protected completion",[&]{reset("storm-committed",{});fixtureRecoveryJournal=json::object();progressFile({{"phase","installing"},{"version","0.0.99"}});writeText(updateTransactionStatePath(),"{\"phase\":\"committed\",\"version\":\"0.0.99\",\"pid\":1}");check(fixtureActualStateRead().value("phase",std::string())!="completed","unprotected state fabricated completed install");});
    for(const auto& field:std::vector<std::pair<std::string,json>>{{"percent","100"},{"downloadedBytes",-1},{"repairAuthorized",true},{"installerActive",true},{"phase",json::array()},{"updatedAt",18446744073709551615ULL}})test("progress invalid "+field.first,[&]{reset("storm-progress-"+std::to_string(rows.size()),{});progressFile({{"phase","completed"},{"version","0.0.99"},{field.first,field.second}});const auto value=fixtureActualStateRead();check(value.value("phase",std::string())!="completed"&&!value.value("repairAuthorized",false)&&!value.value("installerActive",false),"bad progress fields fabricated applied/repair state");});
    test("cached malformed progress defaults without throw",[&]{reset("storm-cache",{});g_updateProgress=json::array({1,2});check(fixtureActualProgressRead().is_object(),"cached scalar or array escaped document guard");g_updateProgress=json::object();});

    const auto archives=[&](const fspath::path& source){std::set<fspath::path> out;for(const auto& file:fspath::directory_iterator(source.parent_path()))if(file.path().filename().wstring().starts_with(source.filename().wstring()+L".ymcc-invalid-"))out.insert(file.path());return out;};
    const auto exactArchive=[&](const fspath::path& path,const std::set<fspath::path>& old,const std::string& raw){auto current=archives(path);std::vector<fspath::path> fresh;for(const auto& file:current)if(!old.contains(file)&&readText(file)==raw)fresh.push_back(file);check(fresh.size()==1,"original updater preimage not preserved exactly once");};
    for(const auto& raw:std::vector<std::string>{"", "{broken", std::string(65537,'x')})test("explicit policy repair does not require original archive "+std::to_string(rows.size()),[&]{reset("storm-repair-"+std::to_string(rows.size()),{});putPolicy(raw);const auto old=archives(updatePredownloadPolicyPath());auto policy=updatePredownloadPolicyRead();policy["enabled"]=true;updatePredownloadPolicyWrite(policy);check(ymcc::updateconfig::policyValid(json::parse(policyFile())),"policy replacement invalid");check(updatePredownloadPolicyRead().at("enabled")==true,"explicit policy repair did not become readable");});
    test("failed repaired policy write restores damaged original",[&]{reset("storm-repair-fault",{});putPolicy("{broken");auto policy=updatePredownloadPolicyRead();policy["enabled"]=true;failMetadataWrite=metadataWrites+1;bool refused=false;try{updatePredownloadPolicyWrite(policy);}catch(...){refused=true;}failMetadataWrite=0;check(refused&&policyFile()=="{broken","failed repair lost original or reported success");updatePredownloadPolicyWrite(policy);check(updatePredownloadPolicyRead().at("enabled")==true,"repair did not retry after release");});
    test("removed update target remains absent after save",[&]{reset("storm-target-remove",{});auto p=valid;p["targetVersion"]="0.0.99";p["targetSha256"]=std::string(64,'a');putPolicy(p.dump());auto policy=updatePredownloadPolicyRead();policy.erase("targetVersion");policy.erase("targetSha256");updatePredownloadPolicyWrite(policy);check(!updatePredownloadPolicyRead().contains("targetVersion"),"merge resurrected explicitly retired target");});
    test("protected unfinished receipt overrides lost progress",[&]{reset("storm-protected-open",{});g_updateProgress=json::object();writeText(updateProgressPath(),"{broken");fixtureRecoveryJournal={{"schema",1},{"owner","YMCC.FullInstall"},{"operationId","protected-op"},{"phase","applying"},{"version","0.0.99"},{"sha256",std::string(64,'a')},{"exePath",ymcc::updaterecovery::utf8(fixtureExe)},{"powerControl",ymcc::updaterecovery::utf8(POWER_CONTROL_DIR)}};const auto value=fixtureActualStateRead();check(value.at("repairAuthorized")==true&&value.at("phase")=="interrupted"&&value.at("version")=="0.0.99","trusted unfinished transaction lost to bad diagnostics");});
    test("repair preserves only matching install failure",[&]{
        reset("storm-protected-failure",{});
        fixtureRecoveryJournal={{"schema",1},{"owner","YMCC.FullInstall"},{"operationId","protected-op"},{"phase","repair-required"},{"version","0.0.99"},{"sha256",std::string(64,'a')},{"exePath",ymcc::updaterecovery::utf8(fixtureExe)},{"powerControl",ymcc::updaterecovery::utf8(POWER_CONTROL_DIR)}};
        const json failure={{"phase","failed"},{"stage","install"},{"operationId","protected-op"},{"version","0.0.99"},{"sha256",std::string(64,'A')},{"error","startup did not finish"}};
        fixturePriorFailures=json::array();
        g_updateProgress=failure;g_updateProgress["operationId"]="different-op";
        check(fixtureActualStateRead().at("error")==""&&fixturePriorFailures.empty(),"unrelated failure cannot consume diagnostic slot");
        g_updateProgress=failure;
        const auto value=fixtureActualStateRead();
        check(fixtureActualStateRead()==value&&fixturePriorFailures.size()==1&&
              fixturePriorFailures.at(0)==json{{"targetVersionV1","0.0.99"},{"errorKindV1","other"},{"repairPendingV1",false}},
              "one sanitized prior failure observation without changing repair or exporting caller text");
        check(value.at("repairAuthorized")==true&&value.at("phase")=="interrupted"&&value.at("error")==failure.at("error"),"same transaction lost its failure detail");
        for(const auto& [key,other]:std::initializer_list<std::pair<const char*,std::string>>{{"operationId","other-op"},{"version","0.0.98"},{"sha256",std::string(64,'b')},{"stage","download"}}){
            g_updateProgress=failure;g_updateProgress[key]=other;
            check(fixtureActualStateRead().at("error")=="","unrelated diagnostic leaked into a trusted repair");
        }
    });
    test("ordinary export allows only fixed update evidence",[&]{
        using ymcc::updateconfig::exportEvidence;
        const json progress={{"stage","download"},{"phase","downloading"},{"version","0.0.99"},{"downloadedBytes",7},{"attempt",2},
            {"lastError","HTTP 502: https://example.invalid/private?token=secret"},{"url","https://example.invalid/private"},{"operationId","secret-op"}};
        const json state={{"phase","rolled-back"},{"version","0.0.99"},{"token","secret-handshake"},{"error","new YeManCC process did not complete startup handshake"}};
        const json journal={{"phase","repair-required"},{"version","0.0.99"},{"exePath","C:\\private\\YeManCC.exe"},{"sha256",std::string(64,'a')}};
        const auto evidence=exportEvidence(progress,state,journal);const auto raw=evidence.dump();
        for(const auto& [detail,kind]:std::initializer_list<std::pair<const char*,const char*>>{
            {"Update package archive entries are unsafe","unsafe-archive"},
            {"UPDATE_ARCHIVE_READER_UNAVAILABLE","archive-reader"},{"Failed to extract update package","extract"}}){
            const json failure={{"phase","failed"},{"stage","install"},{"version","0.0.99"},{"error",detail}};
            const auto record=exportEvidence(failure,json::object(),json::object()).at("progress");
            check(record.at("errorKind")==kind && !record.contains("error"),"archive error classification changed or leaked detail");
        }
        check(evidence.at("progress").at("httpStatus")==502&&evidence.at("progress").at("downloadedBytes")==7&&evidence.at("progress").at("version")=="0.0.99","download evidence lost");
        check(evidence.at("helperState").at("errorKind")=="startup-handshake"&&evidence.at("protectedJournal").at("phase")=="repair-required","helper or journal evidence lost");
        for(const auto* secret:{"private","secret","sha256","operationId","token"})check(raw.find(secret)==std::string::npos,"private update data exported");
        check(!exportEvidence(json::object(),{{"phase",123}},json::object()).at("helperState").at("present").get<bool>(),"invalid helper record claimed present");
        for(const auto& [code,kind]:std::initializer_list<std::pair<const char*,const char*>>{
            {"UPDATE_INSTALLER_LAUNCH_BLOCKED_BY_ANTIVIRUS","helper-antivirus-block"},
            {"UPDATE_INSTALLER_LAUNCH_FAILED","helper-launch"},
            {"UPDATE_INSTALLER_HELPER_EXITED","helper-exited"},
            {"UPDATE_INSTALLER_HELPER_OBSERVATION_FAILED","helper-observation"},
            {"UPDATE_INSTALLER_START_FAILED","helper-start"}}){
            const auto detail=std::string(code)+": exitCode=1 HTTP 502: C:\\private\\helper.ps1 secret-token";
            const json failure={{"phase","failed"},{"stage","install"},{"version","0.0.99"},{"error",detail}};
            const auto result=exportEvidence(failure,json::object(),json::object());
            const auto& projected=result.at("progress");
            check(projected.at("errorKind")==kind&&!projected.contains("httpStatus"),"helper failure misclassified");
            const auto serialized=result.dump();
            for(const auto* secret:{"private","secret-token","exitCode","HTTP 502"})
                check(serialized.find(secret)==std::string::npos,"raw helper failure leaked");
        }
        const auto lookalike=exportEvidence({{"phase","failed"},{"error","UPDATE_INSTALLER_HELPER_EXITED_UNKNOWN: exitCode=1"}},json::object(),json::object());
        check(lookalike.at("progress").at("errorKind")=="other","unknown helper code accepted");
    });
    test("committed repair and cache refill observations stay distinct",[&]{
        reset("storm-committed-repair-refill",{});
        fixtureRecoveryJournal={{"schema",1},{"owner","YMCC.FullInstall"},{"operationId","protected-op"},
            {"phase","committed"},{"repairPending",true},{"version","0.0.99"},{"sha256",std::string(64,'a')},
            {"exePath",ymcc::updaterecovery::utf8(fixtureExe)},{"powerControl",ymcc::updaterecovery::utf8(POWER_CONTROL_DIR)}};
        json receipt={{"operationId","refill"},{"phase","downloaded"},{"stage","install"},
            {"version","0.0.99"},{"sha256",std::string(64,'a')}};
        progressFile(receipt);
        const auto startup=fixtureActualStateRead();
        check(startup.at("phase")=="interrupted"&&startup.at("repairAuthorized")==true&&
              startup.at("operationId")=="protected-op","startup lost committed repair");
        const auto transfer=fixtureActualStateRead("refill");
        check(transfer.at("phase")=="downloaded"&&!transfer.contains("repairAuthorized")&&
              !transfer.contains("installerActive"),"refill observation lost completion or inherited repair authority");
        check(fixtureActualStateRead("other-refill").empty(),"another operation observed the terminal receipt");
        receipt["repairAuthorized"]=true;
        progressFile(receipt);
        check(fixtureActualStateRead("refill").empty(),"writable receipt attempted to supply repair authority");
        progressFile({{"operationId","refill"},{"phase","installing"},{"stage","install"}});
        check(fixtureActualStateRead("refill").empty(),"install progress appeared as a download observation");
    });
    test("protected committed receipt is the completion authority",[&]{reset("storm-protected-complete",{});g_updateProgress=json::object();fixtureRecoveryJournal={{"schema",1},{"owner","YMCC.FullInstall"},{"operationId","protected-op"},{"phase","committed"},{"version","0.0.99"},{"sha256",std::string(64,'a')},{"exePath",ymcc::updaterecovery::utf8(fixtureExe)},{"powerControl",ymcc::updaterecovery::utf8(POWER_CONTROL_DIR)}};const auto value=fixtureActualStateRead();check(value.at("phase")=="completed"&&value.at("percent")==100&&!value.at("repairAuthorized").get<bool>(),"trusted committed transaction could not complete safely");});
    test("protected commit for different version cannot complete current job",[&]{reset("storm-protected-wrong-version",{});progressFile({{"phase","installing"},{"version","0.0.99"}});fixtureRecoveryJournal={{"phase","committed"},{"version","0.0.98"}};check(fixtureActualStateRead().at("phase")!="completed","other version receipt completed current operation");});
    test("actual progress writer replaces corrupt snapshot without archive dependency",[&]{reset("storm-progress-write",{});g_updateProgress=json::object();writeText(updateProgressPath(),"{broken");const auto old=archives(updateProgressPath());fixtureActualProgressPost({{"phase","downloading"},{"version","0.0.99"},{"percent",10}});check(json::parse(readText(updateProgressPath())).at("percent")==10,"valid new diagnostic snapshot blocked by old bytes or archive dependency");check(fixtureActualProgressRead().at("percent")==10,"runtime progress not retained after persistence");});
    test("progress persistence failure stays live but reports unknown durable state",[&]{reset("storm-progress-write-failure",{});g_updateProgress=json::object();writeText(updateProgressPath(),"{broken");failMetadataWrite=metadataWrites+1;fixtureActualProgressPost({{"phase","downloading"},{"percent",10}});failMetadataWrite=0;const auto value=fixtureActualProgressRead();check(value.at("percent")==10&&value.contains("snapshotPersistenceError")&&readText(updateProgressPath())=="{broken","failed diagnostic save hid live state or pretended persistence");fixtureActualProgressPost({{"phase","downloading"},{"percent",11}});check(!fixtureActualProgressRead().contains("snapshotPersistenceError")&&json::parse(readText(updateProgressPath())).at("percent")==11,"released progress persistence fault cannot retry");});
    const std::string payload="UPDATER CONFIG INERT PAYLOAD";writeText(fixtureRoot/"config-expected.bin",payload);const auto hash=sha256File((fixtureRoot/"config-expected.bin").wstring());
    const auto target=std::to_string(APP_VER_MAJOR)+"."+std::to_string(APP_VER_MINOR)+"."+std::to_string(APP_VER_PATCH+1);
    const json args={{"url",ymcc::update_download::packageUrl(target)},{"version",target},{"sha256",hash},{"operationId","config-op"}};
    const json meta={{"url",args["url"]},{"version",target},{"sha256",hash},{"etag","\"A\""},{"totalBytes",payload.size()}};
    test("manual download survives old disabled policy and stale cache",[&]{
        reset("storm-manual-legacy",{full(payload)});
        auto old=valid;
        old["enabled"]=false;
        old["failureCount"]=32;
        old["nextCheckAt"]=INT64_MAX;
        old["cacheQuietUntil"]=static_cast<int64_t>(time(nullptr))*1000+300000;
        old["targetVersion"]="0.0.37";
        old["targetSha256"]=std::string(64,'b');
        putPolicy(old.dump());
        writeText(dataRoot/"update/package.zip.part","stale");
        writeText(dataRoot/"update/package.zip.part.json","{broken");
        fixtureDownloadUpdate(args);
        check(requestCount==1 && requestHeaders.at(0).find(L"Range:")==std::wstring::npos &&
              sha256File((dataRoot/"update/package.zip").wstring())==hash &&
              policyFile()==old.dump(),"manual download blocked, stale bytes reused or background consent changed");
    });
    for(const auto& kind:std::vector<std::string>{"future","locked","directory"})test("resume "+kind+" uses bounded new-data-first recovery",[&]{
        reset("storm-resume-"+kind,{kind=="locked"?partial(4,payload):full(payload)});const auto part=dataRoot/"update/package.zip.part",side=dataRoot/"update/package.zip.part.json";
        writeText(part,payload.substr(0,4));HANDLE held=INVALID_HANDLE_VALUE;auto document=meta;document["schemaVersion"]=99;
        if(kind=="directory")fspath::create_directory(side);else writeText(side,kind=="future"?document.dump():meta.dump());
        if(kind=="locked"){
            held=CreateFileW(side.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
            check(held!=INVALID_HANDLE_VALUE,"exclusive resume metadata lock was not acquired");
        }
        bool refused=false;try{fixtureDownloadUpdate(args);}catch(...){refused=true;}if(held!=INVALID_HANDLE_VALUE)CloseHandle(held);
        if(kind=="locked"){
            check(refused&&requestCount==0,"locked metadata must fail bounded before network");
            check(readText(part)==payload.substr(0,4)&&readText(side)==meta.dump(),"locked attempt changed the resume state");
            fixtureDownloadUpdate(args);
            check(requestCount==1&&requestHeaders[0].find(L"Range: bytes=4-")!=std::wstring::npos&&
                  readText(dataRoot/"update/package.zip")==payload,"same operation did not resume after metadata lock release");
        }
        else check(!refused&&requestCount==1&&requestHeaders[0].find(L"Range:")==std::wstring::npos&&readText(dataRoot/"update/package.zip")==payload,"old resume annotations blocked fresh verified download");
    });
    test("duplicate resume identity preserved before fresh download",[&]{reset("storm-resume-duplicate",{full(payload)});const auto part=dataRoot/"update/package.zip.part",side=dataRoot/"update/package.zip.part.json";const auto raw=std::string("{\"url\":\"foreign\",")+meta.dump().substr(1);writeText(part,payload.substr(0,4));writeText(side,raw);const auto old=archives(side),oldPart=archives(part);fixtureDownloadUpdate(args);check(requestCount==1&&requestHeaders[0].find(L"Range:")==std::wstring::npos,"duplicate resume data was appended");exactArchive(side,old,raw);exactArchive(part,oldPart,payload.substr(0,4));check(readText(dataRoot/"update/package.zip")==payload,"fresh resumed recovery did not require final SHA");});

    test("actual fractional download speed remains valid progress",[&]{reset("storm-progress-fractional",{});g_updateProgress=json::object();fixtureActualProgressPost({{"phase","downloading"},{"version","0.0.99"},{"speedBps",12.345},{"etaSeconds",3},{"percent",42.1}});const auto value=fixtureActualProgressRead();check(value.at("phase")=="downloading"&&value.at("speedBps")==12.345&&value.at("percent")==42.1,"strict validation broke actual floating-point speed producer");});
    for(const auto& field:std::vector<std::string>{"sha256","operationId"})test("protected committed identity binds "+field,[&]{reset("storm-protected-id-"+field,{});progressFile({{"phase","installing"},{"version","0.0.99"},{field,field=="sha256"?std::string(64,'b'):std::string("new-op")}});fixtureRecoveryJournal={{"phase","committed"},{"version","0.0.99"},{"sha256",std::string(64,'a')},{"operationId","old-op"}};check(fixtureActualStateRead().at("phase")!="completed","same-version foreign commit completed another operation");});
    test("invalid input diagnostic preserves an actionable failure",[&]{reset("storm-invalid-request",{});g_updateProgress=json::object();fixtureActualProgressPost({{"phase","failed"},{"version","bad"},{"sha256","bad"},{"error","invalid-version"},{"message","cannot start invalid input"}});const auto value=fixtureActualProgressRead();check(value.at("phase")=="failed"&&value.at("error")=="invalid-version"&&!value.contains("version"),"invalid request erased the actual failure or kept false identity");});

    for(const auto& kind:std::vector<std::string>{"short","flush","publish"})test("actual atomic writer "+kind+" refuses and retries",[&]{reset("storm-real-atomic-"+kind,{});putPolicy(valid.dump());const auto original=policyFile();auto policy=updatePredownloadPolicyRead();policy["enabled"]=true;ioShortWrite=kind=="short";ioFailFlush=kind=="flush";ioFailPublish=kind=="publish";bool refused=false;try{updatePredownloadPolicyWrite(policy);}catch(...){refused=true;}ioShortWrite=ioFailFlush=ioFailPublish=false;check(refused&&policyFile()==original,"failed real atomic writer changed source or acknowledged saved");for(const auto& file:fspath::directory_iterator(dataRoot/"update"))check(file.path().extension()!=L".tmp","failed real writer retained owned temp");updatePredownloadPolicyWrite(policy);check(updatePredownloadPolicyRead().at("enabled")==true,"released atomic failure cannot retry");});
    test("actual atomic writer post-publication fault is detected",[&]{reset("storm-real-readback",{});putPolicy(valid.dump());auto policy=updatePredownloadPolicyRead();policy["enabled"]=true;ioCorruptAfterPublish=true;bool refused=false;try{updatePredownloadPolicyWrite(policy);}catch(...){refused=true;}ioCorruptAfterPublish=false;check(refused&&policyFile()=="{external-publication-corruption"&&updatePredownloadPolicyRead().contains("configReadError"),"unconfirmed actual write lost diagnostic");updatePredownloadPolicyWrite(policy);check(updatePredownloadPolicyRead().at("enabled")==true,"postpublish corruption cannot repair explicitly");});

    for(const auto& mode:std::vector<std::string>{"utf8-bom","utf16-le","utf16-be"})test("supported policy encoding "+mode,[&]{reset("storm-encoding-"+mode,{});const auto text=valid.dump();std::string raw;if(mode=="utf8-bom")raw="\xef\xbb\xbf"+text;else{raw=mode=="utf16-le"?std::string("\xff\xfe",2):std::string("\xfe\xff",2);for(unsigned char c:text){raw+=mode=="utf16-le"?std::string({static_cast<char>(c),'\0'}):std::string({'\0',static_cast<char>(c)});}}putPolicy(raw);check(updatePredownloadPolicyRead().at("failureCount")==2&&policyFile()==raw,"valid encoded policy rejected or changed by read");auto policy=updatePredownloadPolicyRead();policy["enabled"]=true;updatePredownloadPolicyWrite(policy);check(updatePredownloadPolicyRead().at("enabled")==true,"encoded policy cannot save normally");});
    test("deep policy is inactive and bounded before normalization",[&]{reset("storm-depth",{});std::string nested="0";for(unsigned i=0;i<1500;++i)nested="{\"next\":"+nested+"}";const auto raw="{\"schemaVersion\":1,\"enabled\":true,\"unknown\":"+nested+"}";putPolicy(raw);check(updatePredownloadPolicyRead().contains("configReadError")&&policyFile()==raw,"deep policy consumed or rewritten by read");const auto old=archives(updatePredownloadPolicyPath());auto policy=updatePredownloadPolicyRead();policy["enabled"]=true;updatePredownloadPolicyWrite(policy);check(ymcc::updateconfig::policyValid(json::parse(policyFile())),"policy replacement invalid");check(updatePredownloadPolicyRead().at("enabled")==true,"deep original cannot be preserved and repaired");});
    test("decoded escaped duplicate policy fields are rejected",[&]{reset("storm-escaped-key",{});const std::string raw="{\"schemaVersion\":1,\"enabled\":false,\"enab\\u006ced\":true}";putPolicy(raw);check(updatePredownloadPolicyRead().contains("configReadError")&&policyFile()==raw,"escaped duplicate bypassed key check");});
    test("bad encoding is discarded without importing fields",[&]{reset("storm-encoding-bad",{});const auto raw=std::string("{\"schemaVersion\":1,\"enabled\":true,\"x\":\"")+std::string(1,static_cast<char>(255))+"\"}";putPolicy(raw);check(updatePredownloadPolicyRead().contains("configReadError")&&policyFile()==raw,"invalid UTF8 granted enabled preference");});
    test("well formed writable completed progress is still unconfirmed",[&]{reset("storm-writable-complete",{});progressFile({{"phase","completed"},{"version","0.0.99"},{"sha256",std::string(64,'a')},{"percent",100}});fixtureRecoveryJournal=json::object();check(fixtureActualStateRead().at("phase")!="completed","writable progress promoted itself to committed");});
    unsigned failed=(!selected.empty()&&rows.size()!=1)?1:0;for(const auto& row:rows)if(!row.at("ok").get<bool>())++failed;
    const json report={{"status",failed?"FAIL":"PASS"},{"caseCount",rows.size()},{"failed",failed},{"cases",rows},{"selectedCase",selected},{"actualExtractedConsumer",true},{"networkIo",false},{"installedOperation",false}};
    writeText(fixtureRoot/"config-storm.json",report.dump(2));std::cout<<"UPDATER_CONFIG_STORM "<<report.dump()<<"\n";return failed?1:0;
}

// Directed continuation of the original native updater consumer. Time/network
// are inert ports; file IO, actual request owner, cancellation and SHA are real.
static int updaterWeakNetwork(){
 fixtureTransferRows=json::array();
 const std::string payload="WEAK NETWORK EXACT PRODUCTION PAYLOAD";
 writeText(fixtureRoot/"weak-expected.bin",payload);const auto hash=sha256File((fixtureRoot/"weak-expected.bin").wstring());
 const std::string version=std::to_string(APP_VER_MAJOR)+"."+std::to_string(APP_VER_MINOR)+"."+std::to_string(APP_VER_PATCH+1);
 const json args={{"url",ymcc::update_download::packageUrl(version)},{"version",version},{"sha256",hash},{"operationId","weak-network"}};
 json records=json::array();const auto pass=[&](const char* name){records.push_back({{"name",name},{"pass",true}});};
 reset("install-refusals",{});
 fixtureInstallRefusals=json::array();
 for(const auto* key:{"sha256","version"}){
  auto bad=args;bad[key]="private";
  for(int i=0;i<3;++i){
   bool rejected=false;
   try{fixtureInstallAdmission(fixturePolicyWrite(bad));}catch(const std::exception&){rejected=true;}
   check(rejected,"invalid install request must fail preflight");
  }
 }
 const auto install=queueInstall(fixturePolicyWrite(args));
 json busyInstall;
 unsigned busyCount=0;
 {
  std::unique_lock<std::mutex> held(g_updateOperationMtx);
  std::jthread worker([&]{
   fixtureInstallRefusals=json::array();
   for(int i=0;i<3;++i){
    try{install();}catch(const std::exception& e){
     if(std::string_view(e.what())=="Another update operation is already in progress")++busyCount;
    }
   }
   busyInstall=std::move(fixtureInstallRefusals);
  });
 }
 check(busyCount==3&&busyInstall==json::array({json{{"reasonV1","operation-lock-unavailable"}}}),
       "install lock refusal is bounded");
 check(fixtureInstallRefusals==json::array({json{{"reasonV1","digest-format"}},json{{"reasonV1","version-check"}}}),
       "install rejection reasons must not carry caller fields");
 fixtureInstallRefusals.push_back(busyInstall.at(0));
 fixtureInstallAdmission(fixturePolicyWrite(args));
 check(fixtureInstallRefusals.size()==3&&requestCount==0&&fixtureTransferRows.empty(),"install admission stops before transport or installer");
 writeText(fixtureRoot/"install-refusals.json",fixtureInstallRefusals.dump(2));
 pass("install refusal separated from download, no installer launched");
 reset("preflight-rejection",{});
 fixtureRejections=json::array();
 for(bool bg:{false,true})for(bool cache:{false,true})for(int k=0;k<3;++k){
  auto bad=args;bad["background"]=bg;bad["cacheOnly"]=cache;
  bad[k==0?"sha256":k==1?"version":"url"]="invalid-fixture-value";
  const auto prior=fixtureRejections.size();
  for(int i=0;i<3;++i){
   bool rejected=false;try{fixtureDownloadUpdate(bad);}catch(const std::exception&){rejected=true;}
   check(rejected&&requestCount==0&&fixtureTransferRows.empty(),"preflight must not enter transfer");
  }
  check(fixtureRejections.size()==prior+1&&fixtureRejections.back()==json{
    {"reasonV1",k==0?"digest-format":k==1?"version-check":"package-url"},{"background",bg},{"cacheOnly",cache}},
    "one bounded preflight record per category and mode without caller fields");
 }
 for(bool bg:{false,true})for(bool cache:{false,true}){
  auto busy=args;busy["background"]=bg;busy["cacheOnly"]=cache;
  const auto request=queueDownload(fixturePolicyWrite(busy));
  // The calling thread owns the lock; only separate workers try to enter.
  std::array<json,4> recordsByThread;
  std::array<unsigned,4> refusals{};
  {
   std::unique_lock<std::mutex> held(g_updateOperationMtx);
   std::vector<std::jthread> contenders;
   for(unsigned i=0;i<recordsByThread.size();++i)contenders.emplace_back([&,i,request]{
    fixtureRejections=json::array();
    fixtureTransferRows=json::array();
    for(int repeat=0;repeat<3;++repeat){
     try{request();}catch(const std::exception& e){
      if(std::string_view(e.what())=="Another update operation is already in progress")++refusals[i];
     }
    }
    if(fixtureTransferRows.empty())recordsByThread[i]=std::move(fixtureRejections);
   });
  }
  const auto prior=fixtureRejections.size();
  for(unsigned i=0;i<recordsByThread.size();++i){
   check(refusals[i]==3&&recordsByThread[i].is_array(),"lock contention preserves rejection without transfer");
   for(const auto& row:recordsByThread[i])fixtureRejections.push_back(row);
  }
  check(requestCount==0&&fixtureRejections.size()==prior+1&&fixtureRejections.back()==json{
   {"reasonV1","operation-lock-unavailable"},{"background",bg},{"cacheOnly",cache}},
   "concurrent lock refusals share one bounded record per mode");
 }
 pass("contended update lock rejected before any transport");
 writeText(fixtureRoot/"preflight-rejections.json",fixtureRejections.dump(2));
 pass("repeated preflight rejection bounded by category and mode");
 reset("slow-progressing-body",{});auto slow=full(payload);slow.chunkLimit=1;slow.readTickMs=10000;scenarios={slow};
 const auto began=fixtureTick.load();fixtureDownloadUpdate(args);
 check(fixtureTransferEnd.at("outcome")=="package-verified"&&fixtureTransferEnd.at("packageSourceV1")=="attempt-loop"&&
       fixtureTransferEnd.at("transferRunV1")>0&&fixtureTransferEnd.size()==7&&fixtureTransferEnd.at("attemptsStartedV1")==1&&
       fixtureTransferEnd.at("packageMismatchV1")==json::array({0,0}),"verified attempt terminal evidence");
 check(requestCount==1&&fixtureTick-began>120000&&readText(dataRoot/"update/package.zip")==payload,"slow progressing transfer restarts at a total deadline or loses bytes");
 check(fixtureClosedHandles==3&&g_updateDownloadControl.status().operation.empty(),"slow success retains transport or operation owner");pass("slow progress survives total duration above per-IO idle timeout");
 for(bool exit:{false,true}){
  reset(exit?"exit-with-pending-body":"game-with-pending-body",{});auto body=full(payload);body.stallBody=true;scenarios={body};
  fixtureHeadersEvent=CreateEventW(nullptr,TRUE,FALSE,nullptr);check(fixtureHeadersEvent!=nullptr,"owned pending-body event setup");
  auto background=args;background["background"]=!exit;std::atomic<bool> signalled{false};
  std::thread cancel([&]{if(WaitForSingleObject(fixtureHeadersEvent,2000)==WAIT_OBJECT_0){signalled=true;if(exit)g_poolCancel=true;else g_updateGameDetected=true;}});
  const auto started=std::chrono::steady_clock::now();bool stopped=false;
  try{fixtureDownloadUpdate(background);}catch(const std::exception&){stopped=true;}
  cancel.join();CloseHandle(fixtureHeadersEvent);fixtureHeadersEvent=nullptr;
  const auto elapsed=std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now()-started).count();
  check(signalled&&stopped&&elapsed<3000&&requestCount==1,"silent body ignores exit/game cancellation");
  check(fixtureTransferEnd.at("transferStageV1")=="transport"&&fixtureTransferEnd.at("attemptsStartedV1")==1&&fixtureTransferEnd.at("outcome")== (exit?"failed":"paused"),"transport cancellation evidence");
  check(!fspath::exists(dataRoot/"update/package.zip")&&fixtureClosedHandles==3&&fixtureCallbackContext==0&&g_updateDownloadControl.status().operation.empty(),"cancelled silent-body transfer leaves a ready cache or owned native handles");
  pass(exit?"pending body cancelled by exit with handles returned":"pending body cancelled by game with handles returned");
 }
 reset("offline-round-then-recover",{});Scenario outage;outage.status=503;scenarios={outage,outage,outage};auto background=args;background["background"]=true;bool exhausted=false;
 try{fixtureDownloadUpdate(background);}catch(const std::exception&){exhausted=true;}
 check(exhausted&&requestCount==3&&g_updateDownloadControl.status().operation.empty(),"offline background round does not release ownership after bounded retries");
 check(fixtureTransferRows.at(fixtureTransferRows.size()-2).at("attemptDispositionV1")=="retryable","503 should report retryable before policy exhaustion");
 check(fixtureTransferEnd.at("transferStageV1")=="attempt-result"&&fixtureTransferEnd.at("outcome")=="failed"&&fixtureTransferEnd.at("attemptsStartedV1")==3,"offline exhaustion terminal evidence");
 scenarios={full(payload)};requestCount=0;cursor=0;requestHeaders.clear();fixtureDownloadUpdate(background);
 check(requestCount==1&&readText(dataRoot/"update/package.zip")==payload,"released network outage cannot self-heal on next admitted round");pass("three offline attempts release ownership and next healthy round recovers");
 reset("download-publication-admission",{});
 const auto rendererRequest=fixturePolicyWrite(background);
 const auto enqueued=queueDownload(rendererRequest);
 ++fixturePower.publicationRevision;
 const auto rejectDispatch=[&](const auto& run){
  try{run();}catch(const std::exception& e){return std::string(e.what())=="Background download paused for power transition";}
  return false;
 };
 check(rejectDispatch([&]{queueDownload(rendererRequest)();})&&rejectDispatch(enqueued)&&rejectDispatch([&]{queueDownload(background)();})&&requestCount==0&&
       g_updateDownloadControl.status().operation.empty(),"receive-time stamp renewed stale or missing renderer permission");
 auto metadataOnly=full(payload);
 metadataOnly.onHeaders=[&]{std::lock_guard lock(fixturePowerMutex);++fixturePower.publicationRevision;};
 scenarios={metadataOnly};
 const auto sameStamp=queueDownload(fixturePolicyWrite(background));
 fixturePowerRevocations.revoke();
 check(rejectDispatch(sameStamp)&&requestCount==0&&policyReads==0&&metadataWrites==0&&progressEvents.empty()&&
       fspath::is_empty(dataRoot/"update"),"same-stamp revocation allowed queued download work");
 fixtureRegisterPredownload();
 check(rejectDispatch([&]{policyHandlers.at("app.downloadUpdate")(fixturePolicyWrite(background));})&&requestCount==0,
       "unbound download reached transport");
 fixtureDownloadUpdate(background);
 check(requestCount==1&&readText(dataRoot/"update/package.zip")==payload,"metadata-only publication interrupted an already admitted download");
 pass("renderer and queue publication checked before starting; same-scope metadata does not stop active transfer");
 reset("power-revoked-partial",{});
 auto held=full(payload);held.chunkLimit=4;held.stallBodyAfter=4;scenarios={held,partial(4,payload)};
 const auto oldRequest=queueDownload(fixturePolicyWrite(background));
 fixtureHeadersEvent=CreateEventW(nullptr,TRUE,FALSE,nullptr);check(fixtureHeadersEvent!=nullptr,"owned power-stalled body event setup");
 std::promise<std::string> retired;auto outcome=retired.get_future();
 json retiredRows;
 std::jthread old([&]{
  fixtureTransferRows=json::array();
  try{oldRequest();retired.set_value("success");}catch(const std::exception& e){retired.set_value(e.what());}
  retiredRows=std::move(fixtureTransferRows);
 });
 const bool entered=WaitForSingleObject(fixtureHeadersEvent,2000)==WAIT_OBJECT_0;
 fixtureCoalescedReady();
 const bool returned=outcome.wait_for(std::chrono::milliseconds(650))==std::future_status::ready;
 if(!returned)g_poolCancel=true;
 old.join();CloseHandle(fixtureHeadersEvent);fixtureHeadersEvent=nullptr;g_poolCancel=false;
 const auto terminal=outcome.get();
 check(entered&&returned&&terminal=="Background download paused for power transition","public power revocation returns pending package transport without renderer cancellation");
 check(!g_updateGameDetected&&requestCount==1&&fixtureClosedHandles==3&&!fixtureCallbackContext&&g_updateDownloadControl.status().operation.empty(),"game remains idle and old transfer returns every transport owner");
 check(readText(dataRoot/"update/package.zip.part")==payload.substr(0,4)&&!fspath::exists(dataRoot/"update/package.zip")&&updateProgressRead().value("phase","")=="interrupted","power pause retains exact partial and publishes no ready package");
 check(retiredRows.size()==1&&retiredRows.at(0).at("outcome")=="power-interrupted"&&
       retiredRows.at(0).at("transferStageV1")=="transport"&&retiredRows.at(0).at("attemptsStartedV1")==1&&
       retiredRows.at(0).at("background")==true,"power retirement must retain a single transport interruption without a completed attempt");
 fixtureTransferRows.push_back(retiredRows.at(0));
 const auto checkpoint=readText(dataRoot/"update/package.zip.part.json");
 bool oldQueueRejected=false;try{oldRequest();}catch(const std::exception& e){oldQueueRejected=std::string(e.what())==terminal;}
 check(oldQueueRejected&&requestCount==1&&readText(dataRoot/"update/package.zip.part.json")==checkpoint,"queued old power request reaches neither download nor sidecar write");
 const auto sidecar=dataRoot/"update/package.zip.part.json";
 const auto attributes=GetFileAttributesW(sidecar.c_str());
 check(attributes!=INVALID_FILE_ATTRIBUTES&&SetFileAttributesW(sidecar.c_str(),attributes|FILE_ATTRIBUTE_READONLY),"mark retained sidecar read-only before fresh admission");
 auto next=background;next["operationId"]="weak-network-next";
 fixtureRegisterPredownload();
 check(policyHandlers.at("app.updatePredownloadActivity")(fixtureIdleActivity())==true,"current idle receipt permits retained range continuation");
 fixtureDownloadUpdate(next);
 check(requestCount==2&&requestHeaders.back().find(L"Range: bytes=4-")!=std::wstring::npos&&readText(dataRoot/"update/package.zip")==payload,"current operation resumes exact accepted range and verifies SHA");
 pass("coalesced public Ready retires package transfer then resumes retained range with a read-only checkpoint");
 reset("power-revoked-cache-hash",{});writeText(dataRoot/"update/package.zip.part",payload);
 auto cache=background;cache["cacheOnly"]=true;revokeAtHash=true;
 bool hashPaused=false;try{fixtureDownloadUpdate(cache);}catch(const std::exception& e){hashPaused=std::string(e.what())==terminal;}
 check(fixtureTransferEnd.at("outcome")=="power-interrupted"&&fixtureTransferEnd.at("cacheOnly")==true&&
       fixtureTransferEnd.size()==6&&fixtureTransferEnd.at("attemptsStartedV1")==0&&fixtureTransferEnd.at("transferStageV1")=="partial-cache","power interruption terminal evidence");
 const auto interruptedSerial=fixtureTransferEnd.at("transferRunV1");
 check(hashPaused&&!revokeAtHash&&requestCount==0&&g_updateDownloadControl.status().operation.empty()&&!fspath::exists(dataRoot/"update/package.zip")&&readText(dataRoot/"update/package.zip.part")==payload,"cache-only SHA revocation preserves the unpromoted package");
 check(policyHandlers.at("app.updatePredownloadActivity")(fixtureIdleActivity())==true,"current idle receipt permits retained hash continuation");
 fixtureDownloadUpdate(cache);
 check(requestCount==0&&readText(dataRoot/"update/package.zip")==payload&&!fspath::exists(dataRoot/"update/package.zip.part"),"current cache-only verification self-heals with no transport");
 check(fixtureTransferEnd.at("outcome")=="package-verified"&&fixtureTransferEnd.at("packageSourceV1")=="partial-cache"&&
       fixtureTransferEnd.at("transferRunV1")!=interruptedSerial,"partial cache terminal evidence");
 fixtureDownloadUpdate(cache);
 check(requestCount==0&&fixtureTransferEnd.at("packageSourceV1")=="complete-cache"&&fixtureTransferEnd.at("attemptsStartedV1")==0,"complete cache terminal evidence");
 reset("recovery-cache-terminal",{});
 writeText(dataRoot/"update/package.zip.recovery.part",payload);
 fixtureDownloadUpdate(cache);
 check(requestCount==0&&fixtureTransferEnd.at("packageSourceV1")=="recovery-cache"&&fixtureTransferEnd.at("attemptsStartedV1")==0,"recovery cache terminal evidence");
 pass("cache-only SHA returns on public revocation and recovers offline");
 reset("checksum-terminal",{});
 auto wrong=full("UNRELATED FIXTURE BODY");scenarios={wrong,wrong,wrong};
 bool mismatch=false;try{fixtureDownloadUpdate(args);}catch(const std::exception&){mismatch=true;}
 check(mismatch&&requestCount==3&&fixtureTransferEnd.at("transferStageV1")=="hash-mismatch"&&
       fixtureTransferEnd.at("outcome")=="failed"&&fixtureTransferEnd.size()==7&&fixtureTransferEnd.at("attemptsStartedV1")==3&&
       fixtureTransferEnd.at("packageMismatchV1")==json::array({3,3}),"checksum retry terminal evidence");
 pass("checksum mismatch separated from transport and publication");
 reset("checksum-then-recover",{});scenarios={wrong,full(payload)};
 fixtureDownloadUpdate(args);
 check(requestCount==2&&fixtureTransferEnd.at("outcome")=="package-verified"&&
       fixtureTransferEnd.at("packageMismatchV1")==json::array({1,1})&&
       fixtureTransferEnd.at("attemptsStartedV1")==2&&readText(dataRoot/"update/package.zip")==payload,
       "verified retry lost the earlier checksum mismatch");
 pass("later package verification preserves prior mismatch count without package identifiers");
 reset("attempt-local-write",{full(payload)});failMetadataWrite=2;
 bool localStopped=false;
 try{fixtureDownloadUpdate(args);}catch(const std::exception&){localStopped=true;}
 check(localStopped&&requestCount==1&&fixtureTransferEnd.at("transferStageV1")=="local-result"&&
       fixtureTransferRows.at(fixtureTransferRows.size()-2).at("attemptDispositionV1")=="local-failure",
       "response metadata failure was not distinguished from transport");
 pass("local resume persistence failure classified separately");
 reset("attempt-http-refusal",{});Scenario refusal;refusal.status=404;scenarios={refusal};
 bool refused=false;
 try{fixtureDownloadUpdate(args);}catch(const std::exception&){refused=true;}
 check(refused&&requestCount==1&&fixtureTransferRows.at(fixtureTransferRows.size()-2).at("attemptDispositionV1")=="nonretryable",
       "HTTP refusal did not preserve the nonretryable result");
 pass("HTTP refusal classified separately from local failure");
 reset("attempt-restart",{partial(4,payload,"\"B\""),full(payload,"\"B\"")});
 writeText(dataRoot/"update/package.zip.part",payload.substr(0,4));
 writeText(dataRoot/"update/package.zip.part.json",json{{"url",args["url"]},{"sha256",hash},{"version",version},
     {"etag","\"A\""},{"totalBytes",payload.size()}}.dump());
 const auto firstRestart=fixtureTransferRows.size();
 fixtureDownloadUpdate(args);
 check(requestCount==2&&fixtureTransferRows.at(firstRestart).at("attemptDispositionV1")=="restart-required"&&
       fixtureTransferEnd.at("outcome")=="package-verified"&&readText(dataRoot/"update/package.zip")==payload,
       "validator change must report restart before clean attempt");
 pass("changed entity triggers restart then verification");
 check(fixtureTransferRows.at(firstRestart).at("resumePolicyV1")=="ordinary"&&
       fixtureTransferRows.at(firstRestart+1).at("resumeBytes")==0,"ordinary restart proposal must reset");
 {
  using namespace ymcc::update_download;
  const auto large=std::string(3*1024*1024,'P')+"final";
  writeText(fixtureRoot/"weak-large.bin",large);
  const auto digest=sha256File((fixtureRoot/"weak-large.bin").wstring());
  auto largeArgs=args;largeArgs["sha256"]=digest;
  const auto cdn=routeUrl(Route::cdn,packageUrl(version));
  const size_t saved=1024*1024;
  for(bool changed:{false,true}){
   auto outage=full("");outage.status=503;
   reset(changed?"official-prefix-changed":"official-prefix-accepted",{outage,partial(saved,large,changed?"\"B\"":"\"A\""),full(large,"\"B\"")});
   rememberOfficialUpdateOffer(json{{"version",version},{"sha256",digest},{"packageBytes",large.size()}},true);
   writeText(dataRoot/"update/package.zip.part",large.substr(0,saved));
   writeText(dataRoot/"update/package.zip.part.json",json{{"url",cdn},{"version",version},{"sha256",digest},
       {"etag","\"A\""},{"totalBytes",large.size()}}.dump());
   const auto start=fixtureTransferRows.size();
   fixtureDownloadUpdate(largeArgs);
   const auto& official=fixtureTransferRows.at(start+1);
   check(requestCount==(changed?3:2)&&official.at("resumePolicyV1")=="official-prefix"&&
         official.at("route")==0&&official.at("resumeBytes")==saved&&
         requestHeaders.at(1).find(L"Range: bytes=1048576-")!=std::wstring::npos&&
         readText(dataRoot/"update/package.zip")==large,"official prefix evidence must survive header callback");
   if(changed){
    const auto& clean=fixtureTransferRows.at(start+2);
    check(official.at("attemptDispositionV1")=="restart-required"&&clean.at("resumeBytes")==0&&
          clean.at("resumePolicyV1")=="ordinary"&&requestHeaders.at(2).find(L"Range:")==std::wstring::npos,
          "changed official prefix must show separate clean proposal");
   }else check(official.at("resumeStageV1")=="metadata-saved","accepted official prefix should persist metadata");
  }
  pass("official prefix policy before headers and clean restart after validator change");
 }
 for(const auto& event:fixtureTransferRows){
  check(!event.contains("url")&&!event.contains("operationId")&&!event.contains("error")&&
        !event.contains("sha256")&&!event.contains("version"),"transfer evidence contains request text");
 }
 writeText(fixtureRoot/"transfer-caller-rows.json",fixtureTransferRows.dump(2));
 const json report={{"status","PASS"},{"records",records},{"checks",checks},{"networkIo",false},{"installedOperation",false},{"actualExtractedConsumer",true}};
 writeText(fixtureRoot/"weak-network.json",report.dump(2));std::cout<<"UPDATER_WEAK_NETWORK "<<report.dump()<<"\n";return 0;
}

static int updaterManifestSerialization(){
    const std::string payload=R"({"version":"99.0.0","sha256":"fixture-value"})";
    auto held=full(payload);held.stallHeaders=true;
    auto bad=full("not-json");
    reset("manifest-queue-same-stamp",{full(payload)});fixtureRegisterPredownload();
    const json foreground={{"url","https://fixture.invalid/manifest"}},background={{"url","https://fixture.invalid/manifest"},{"background",true}};
    const auto retired=[](const IpcFn& run,const json& args){
        try{(void)run(args);}catch(const std::exception& e){return std::string_view(e.what())=="Update manifest check retired by power transition";}
        return false;
    };
    const auto stale=fixturePolicyWrite(background);
    ++fixturePower.publicationRevision;
    const auto rejectIngress=[&](const json& args){
        try{(void)queueManifest(args);}catch(const std::exception& e){return std::string_view(e.what())=="Update manifest check retired by power transition";}
        return false;
    };
    check(rejectIngress(stale)&&rejectIngress(background)&&requestCount==0&&policyReads==0,
          "stale or missing renderer publication rejects manifest at ingress");
    const auto queuedSameStamp=queueManifest(fixturePolicyWrite(background));
    fixturePowerRevocations.revoke();
    check(retired(queuedSameStamp,background)&&requestCount==0&&policyReads==0,"same-stamp revocation allowed queued manifest work");
    check(retired(policyHandlers.at("app.checkUpdate"),foreground)&&requestCount==0,"unbound manifest reached transport");
    reset("manifest-serialization",{held,bad,full(payload)});
    const auto openFixtureWait=[] {
        fixtureHeadersEvent=CreateEventW(nullptr,TRUE,FALSE,nullptr);
        fixtureSyncManifestRelease=CreateEventW(nullptr,TRUE,FALSE,nullptr);
        check(fixtureHeadersEvent&&fixtureSyncManifestRelease,"fixture transport events exist");
    };
    const auto closeFixtureWait=[] {
        CloseHandle(fixtureHeadersEvent);CloseHandle(fixtureSyncManifestRelease);
        fixtureHeadersEvent=fixtureSyncManifestRelease=nullptr;
    };
    openFixtureWait();
    json first;
    std::exception_ptr firstError;
    std::jthread old([&]{try{first=runManifest(background);}catch(...){firstError=std::current_exception();}});
    const bool started=WaitForSingleObject(fixtureHeadersEvent,2000)==WAIT_OBJECT_0;
    bool declined=false;
    if(started){try{runManifest(foreground);}catch(const std::exception& e){declined=std::string(e.what())=="Update manifest check already running";}}
    const auto heldCalls=requestCount;
    if(started&&fixtureCallback&&fixtureCallbackContext)fixtureCallback(reinterpret_cast<HINTERNET>(3),fixtureCallbackContext,WINHTTP_CALLBACK_STATUS_HEADERS_AVAILABLE,nullptr,0);
    SetEvent(fixtureSyncManifestRelease);old.join();closeFixtureWait();
    check(started&&!firstError&&first==json::parse(payload),"background manifest completes after explicit release");
    check(declined&&heldCalls==1,"foreground and background callers share one native manifest slot");
    bool failed=false;try{runManifest(foreground);}catch(const json::parse_error&){failed=true;}
    check(failed,"native slot allows another request after old completion");
    check(runManifest(background)==json::parse(payload)&&requestCount==3&&fixtureClosedHandles==9&&!fixtureCallbackContext,
        "HTTP error returns the native slot and next admitted request succeeds");
    for(const bool stallBody:{false,true}) {
        auto stalled=full(payload);stalled.stallHeaders=!stallBody;stalled.stallBody=stallBody;
        reset(stallBody?"manifest-stalled-body":"manifest-stalled-headers",{stalled,full(payload)});
        openFixtureWait();const auto args=fixturePolicyWrite(stallBody?foreground:background);const auto queued=queueManifest(args);
        std::promise<std::string> completion;auto completed=completion.get_future();
        std::jthread worker([&]{try{queued(args);completion.set_value("success");}catch(const std::exception& e){completion.set_value(e.what());}});
        const bool pending=WaitForSingleObject(fixtureHeadersEvent,2000)==WAIT_OBJECT_0;
        const auto queuedBeforeSleep=queueManifest(fixturePolicyWrite(background));
        {std::lock_guard lock(fixturePowerMutex);++fixturePower.suspendSerial;++fixturePower.publicationRevision;}
        fixturePowerRevocations.revoke();
        const bool settled=completed.wait_for(std::chrono::milliseconds(650))==std::future_status::ready;
        SetEvent(fixtureSyncManifestRelease);worker.join();closeFixtureWait();const auto result=completed.get();
        check(pending&&settled&&result=="Update manifest check retired by power transition",
              stallBody?"public power retirement releases stalled manifest body":"public power retirement releases stalled manifest headers");
        check(requestCount==1&&fixtureClosedHandles==3&&!fixtureCallbackContext,"retired manifest releases each handle and callback context once");
        check(retired(queuedBeforeSleep,background)&&requestCount==1,"sleep-retired queued manifest reaches no transport");
        check(policyHandlers.at("app.updatePredownloadActivity")(fixtureIdleActivity())==true,
              "current Ready needs a new idle receipt after power retirement");
        check(runManifest(background)==json::parse(payload)&&requestCount==2&&fixtureClosedHandles==6&&!fixtureCallbackContext,
              "new Ready reuses manifest slot and closes its own transport");
    }
    const auto expired=queueManifest(fixturePolicyWrite(foreground));fixtureTick+=40001;
    bool deadline=false;try{expired(foreground);}catch(const std::exception& e){deadline=std::string(e.what()).find("deadline exceeded (phase=queue)")!=std::string::npos;}
    check(deadline&&requestCount==2,"manifest uses one native deadline including queue wait");
    const json official={{"url",std::string(ymcc::update_download::manifestUrl)}};
    const json fresh={{"version","99.0.0"},{"sha256",std::string(64,'a')}};
    const json automatic={{"url",std::string(ymcc::update_download::manifestUrl)},{"background",true}};
    for(const bool playing:{false,true}){
        reset(playing?"manual-during-game":"manual-without-observation",{full(fresh.dump())});
        if(playing)g_updateGameDetected=true;else g_updateGameObservationTick=0;
        bool denied=false;
        try{runManifest(automatic);}catch(const std::exception& e){
            denied=std::string(e.what())==(playing?"UPDATE_BACKGROUND_PAUSED:game":"UPDATE_BACKGROUND_PAUSED:observation");
        }
        check(denied&&requestCount==0,"only background requires current idle observation");
        check(runManifest(official)==fresh&&requestCount==1&&fixtureLastManifest.at("background")==false&&
              lastAccessType==WINHTTP_ACCESS_TYPE_DEFAULT_PROXY&&g_officialUpdateOffer.load()->systemDefaultProxy,
              "manual official manifest never requires game admission");
    }
    reset("manual-priority",{held,full(fresh.dump())});
    openFixtureWait();
    std::string retiredBackground;
    std::jthread pendingBackground([&]{try{runManifest(automatic);}catch(const std::exception& e){retiredBackground=e.what();}});
    const bool pendingEntered=WaitForSingleObject(fixtureHeadersEvent,2000)==WAIT_OBJECT_0;
    bool manualAccepted=false;
    if(pendingEntered){try{manualAccepted=runManifest(official)==fresh;}catch(...){}}
    SetEvent(fixtureSyncManifestRelease);pendingBackground.join();closeFixtureWait();
    check(pendingEntered&&manualAccepted&&retiredBackground=="Update manifest check already running"&&
          requestCount==2&&fixtureClosedHandles==6&&!fixtureCallbackContext,
          "manual priority retires a stalled automatic check without overlapping transports");
    reset("clear-revokes-manifest",{held,full(fresh.dump())});
    const auto priorArgs=fixturePolicyWrite(official);
    const auto queuedBeforeClear=queueManifest(priorArgs);
    openFixtureWait();
    std::string clearedReader;
    std::jthread reading([&]{try{runManifest(official);}catch(const std::exception& e){clearedReader=e.what();}});
    const bool readingHeaders=WaitForSingleObject(fixtureHeadersEvent,2000)==WAIT_OBJECT_0;
    bool cacheCleared=false,currentReady=false;
    try {
        cacheCleared=fixtureClearCache(fixturePolicyWrite({{"operationId","clear-prior-read"}})).at("ok")==true;
        if(cacheCleared)currentReady=runManifest(official)==fresh;
    }catch(...){}
    // Bound the negative control even with the deterministic clock stalled.
    if(!currentReady)fixtureTick+=41000;
    SetEvent(fixtureSyncManifestRelease);reading.join();closeFixtureWait();
    bool staleDeclined=false;
    try{queuedBeforeClear(priorArgs);}catch(const std::exception& e){
        staleDeclined=std::string_view(e.what())=="Update manifest retired by cache cleanup";
    }
    check(readingHeaders&&cacheCleared&&currentReady&&staleDeclined&&requestCount==2&&
          clearedReader=="Update manifest retired by cache cleanup"&&fixtureClosedHandles==6,
          "clear releases stalled check for new manual input; queued pre-clear reads never send");
    for(DWORD code:{ERROR_WINHTTP_TIMEOUT,ERROR_WINHTTP_CONNECTION_ERROR}){
        auto disconnected=full("");disconnected.sendError=code;
        reset("manifest-send-"+std::to_string(code),{disconnected,full(fresh.dump())});
        auto args=official;args["background"]=code==ERROR_WINHTTP_CONNECTION_ERROR;
        check(runManifest(args)==fresh&&requestCount==2&&requestHosts[0]==L"raw.githubusercontent.com"&&
              requestHosts[1]==L"api.github.com"&&requestHeaders[1].find(L"application/vnd.github.raw+json")!=std::wstring::npos&&
              fixtureClosedHandles==6&&g_officialUpdateOffer.load()&&lastAccessType==WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY&&
              !g_officialUpdateOffer.load()->systemDefaultProxy,"recover failed send through official API and alternate Windows proxy mode");
    }
    scenarios.push_back(full(fresh.dump()));
    check(runManifest(official)==fresh&&lastAccessType==WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
          "recent verified manifest reuses the working Windows mode");
    auto offline=full("");offline.sendError=ERROR_WINHTTP_CONNECTION_ERROR;
    const auto rejects=[&](std::string_view expected){
        try{(void)runManifest(official);}catch(const std::exception& e){return e.what()==expected;}
        return false;
    };
    auto stalled=full("");stalled.stallHeaders=true;stalled.advanceAtStallMs=7100;
    reset("manifest-primary-stall",{stalled,full(fresh.dump())});
    check(runManifest(official)==fresh&&requestCount==2,"primary cannot consume the backup budget");
    reset("manifest-slow-primary",{stalled,offline,full(fresh.dump())});
    check(runManifest(official)==fresh&&requestCount==3&&requestHosts.back()==L"raw.githubusercontent.com",
          "if API fails after a short probe, allow one longer Raw attempt");
    check(lastAccessType==WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
          "third attempt must not repeat the stalled Raw and default mode pair");
    reset("manifest-host-affinity",{stalled,full(fresh.dump()),full(fresh.dump()),full(fresh.dump())});
    check(runManifest(official)==fresh && runManifest(official)==fresh && requestCount==3 &&
          requestHosts.back()==L"api.github.com" && lastAccessType==WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
          "immediate recheck starts on the proven API host and proxy mode");
    fixtureTick+=301000;
    check(runManifest(official)==fresh && requestHosts.back()==L"raw.githubusercontent.com",
          "short host affinity expires without losing the pinned offer");
    reset("manifest-mixed-errors",{stalled,offline,full(fresh.dump())});
    check(runManifest(official)==fresh&&requestCount==3&&requestHosts.back()==L"raw.githubusercontent.com"&&
          lastAccessType==WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,"mixed transport faults recover without duplicating a route pair");
    reset("manifest-alternate-stall",{offline,stalled,full(fresh.dump())});
    check(runManifest(official)==fresh&&requestCount==3&&requestHosts.back()==L"api.github.com"&&
          lastAccessType==WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,"alternate path stall never repeats the dead host and proxy pair");
    using ymcc::update_download::reportedWinHttpError;
    check(reportedWinHttpError("HTTP request failed (WinHTTP 12029, phase=send)")==12029 &&
          reportedWinHttpError("HTTP request failed (WinHTTP 12002, phase=headers)")==12002 &&
          reportedWinHttpError("HTTP request failed (WinHTTP 12030, phase=body)")==12030 &&
          !reportedWinHttpError("HTTP request failed (WinHTTP 12029, phase=other)") &&
          !reportedWinHttpError("HTTP request failed (WinHTTP 12029, phase=send) trailing") &&
          !reportedWinHttpError("HTTP request failed (WinHTTP 1202x, phase=send)") &&
          !reportedWinHttpError("Update manifest HTTP 12029") && !reportedWinHttpError("HTTP request cancelled during shutdown"),
          "route classification accepts exact reported transport codes only");
    auto unavailable=full("");unavailable.sendError=ERROR_WINHTTP_CANNOT_CONNECT;
    reset("manifest-send-12029",{unavailable,unavailable,full(fresh.dump())});
    check(runManifest(official)==fresh&&requestCount==3&&requestHosts[0]==L"raw.githubusercontent.com"&&
          requestHosts[1]==L"api.github.com"&&requestHosts.back()==L"api.github.com"&&
          lastAccessType==WINHTTP_ACCESS_TYPE_DEFAULT_PROXY&&fixtureClosedHandles==9,
          "two send 12029 failures can recover via API with the other Windows mode");
    reset("manifest-send-12029-reverse",{unavailable,unavailable,full(fresh.dump())});
    rememberOfficialUpdateOffer(fresh,false,true);
    check(runManifest(official)==fresh&&requestCount==3&&requestHosts[0]==L"api.github.com"&&
          requestHosts[1]==L"raw.githubusercontent.com"&&requestHosts[2]==L"raw.githubusercontent.com"&&
          lastAccessType==WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY&&fixtureClosedHandles==9,
          "a formerly healthy API route can fail over in reverse without pinning a dead path");
    reset("manifest-send-12029-offline",{unavailable,unavailable,unavailable});
    check(rejects("UPDATE_MANIFEST_UNAVAILABLE")&&requestCount==3&&!g_officialUpdateOffer.load()&&
          fixtureClosedHandles==9&&!fixtureCallbackContext,
          "persistent 12029 terminates without publishing, leaking handles or starting a fourth hop");
    check(fixtureLastManifest.at("manifestCodeDomainV1")=="winhttp-text"&&
          fixtureLastManifest.at("manifestPhaseV1")=="send"&&fixtureLastManifest.at("code")==12029&&
          fixtureManifestStart.at("request")==fixtureLastManifest.at("request")&&
          fixtureManifestStart.at("attempt")==3&&fixtureManifestStart.at("route")=="api"&&
          fixtureManifestStart.at("proxyMode")=="default"&&fixtureManifestStart.at("budgetMs")>0&&
          !fixtureManifestStart.contains("url"),"separate safe start and failed-send evidence for the same request");
    auto dns=unavailable;dns.sendError=ERROR_WINHTTP_NAME_NOT_RESOLVED;
    auto slow=unavailable;slow.sendError=ERROR_WINHTTP_TIMEOUT;
    reset("manifest-dns-timeout",{dns,slow,full(fresh.dump())});
    check(runManifest(official)==fresh&&requestCount==3&&lastAccessType==WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
          "name lookup and WinHTTP timeout recover without waiting for a synthetic deadline");
    reset("manifest-connect-reset",{unavailable,offline,full(fresh.dump())});
    check(runManifest(official)==fresh&&requestCount==3&&requestHosts.back()==L"raw.githubusercontent.com"&&
          lastAccessType==WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,"connect then reset crosses back to unused Raw mode");
    auto serviceDown=full("");serviceDown.status=503;
    reset("manifest-timeout-then-service-down",{stalled,serviceDown,full(fresh.dump())});
    check(runManifest(official)==fresh&&requestCount==3&&requestHosts.back()==L"raw.githubusercontent.com"&&
          lastAccessType==WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,"server outage after primary stall retains alternate Raw retry");
    auto tls=unavailable;tls.sendError=ERROR_WINHTTP_SECURE_FAILURE;
    auto throttle=full(fresh.dump());throttle.status=429;
    for(auto second:{tls,throttle}){
        reset("manifest-connect-then-rejection",{unavailable,second,full(fresh.dump())});
        check(rejects("UPDATE_MANIFEST_UNAVAILABLE")&&requestCount==2&&!g_officialUpdateOffer.load()&&
              fixtureClosedHandles==6,"connection error does not trigger a third attempt after TLS or rate rejection");
    }
    auto gateway=full("");gateway.status=502;
    for(const bool bg:{false,true}){
        for(const DWORD code:{500u,502u,503u,504u}){
            auto second=full("");second.status=code;
            reset("manifest-double-gateway-"+std::to_string(code)+(bg?"-bg":"-manual"),{gateway,second,full(fresh.dump())});
            const auto begin=fixtureTick.load();
            const auto result=runManifest(bg?automatic:official);
            const auto duration=fixtureTick.load()-begin;
            check(result==fresh&&requestCount==3&&requestHosts[0]==requestHosts[2]&&requestHosts[0]!=requestHosts[1]&&
                  lastAccessType==WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY&&fixtureClosedHandles==9&&
                  duration>=(bg?700u:250u)&&duration<=(bg?1500u:700u)&&fixtureLastManifest.at("attempt")==3,
                  "two temporary HTTP failures: one paced, alternate-mode third GET");
        }
    }
    reset("manifest-three-gateway",{gateway,gateway,gateway,full(fresh.dump())});
    check(rejects("UPDATE_MANIFEST_UNAVAILABLE")&&requestCount==3&&!g_officialUpdateOffer.load()&&fixtureClosedHandles==9,
          "no fourth request or invented offer after three gateway failures");
    reset("manifest-gateway-cancel",{gateway,gateway,full(fresh.dump())});
    onFixtureSleep=[]{g_poolCancel=true;};
    check(rejects("Update manifest check cancelled")&&requestCount==2&&!g_officialUpdateOffer.load(),
          "cancellation retires a paced manifest retry before it sends");
    reset("manifest-gateway-power",{gateway,gateway,full(fresh.dump())});
    onFixtureSleep=[]{fixturePowerRevocations.revoke();};
    check(rejects("Update manifest check retired by power transition")&&requestCount==2&&!g_officialUpdateOffer.load(),
          "power retirement during gateway backoff blocks the final GET");
    reset("manifest-gateway-clear",{gateway,gateway,full(fresh.dump())});
    onFixtureSleep=[]{++g_updateManifestEpoch;};
    check(rejects("Update manifest retired by cache cleanup")&&requestCount==2&&!g_officialUpdateOffer.load(),
          "cache cleanup while waiting prevents stale retry publication");
    reset("manifest-gateway-game",{gateway,gateway,full(fresh.dump())});
    onFixtureSleep=[]{g_updateGameDetected=true;};
    bool heldForGame=false;
    try { runManifest(automatic); } catch(const std::exception& e){heldForGame=std::string_view(e.what())=="UPDATE_BACKGROUND_PAUSED:game";}
    check(heldForGame&&requestCount==2&&!g_officialUpdateOffer.load(),
          "new game observation stops the background retry before sending");
    reset("manifest-gateway-manual-game",{gateway,gateway,full(fresh.dump())});
    onFixtureSleep=[]{g_updateGameDetected=true;};
    check(runManifest(official)==fresh&&requestCount==3,"a game cannot veto a manual manifest retry");
    reset("manifest-gateway-expire",{gateway,gateway,full(fresh.dump())});
    onFixtureSleep=[]{fixtureTick+=41000;};
    check(rejects("UPDATE_MANIFEST_UNAVAILABLE")&&requestCount==2&&!g_officialUpdateOffer.load(),
          "paced retry never resets the single queue and transfer deadline");
    auto terminal=gateway;terminal.status=501;
    for(const auto& stop:{tls,throttle,terminal,full("not json")}){
        reset("manifest-gateway-then-terminal",{gateway,stop,full(fresh.dump())});
        check(rejects("UPDATE_MANIFEST_UNAVAILABLE")&&requestCount==2&&!g_officialUpdateOffer.load(),
              "gateway followed by a terminal response does not expand retry scope");
    }
    reset("manifest-gateway-bad-third",{gateway,gateway,full("{}")});
    check(rejects("UPDATE_MANIFEST_INVALID")&&requestCount==3&&!g_officialUpdateOffer.load(),
          "a successful transport still needs a trusted version and digest");
    reset("manifest-both-down",{offline,offline,full(fresh.dump())});
    check(rejects("UPDATE_MANIFEST_UNAVAILABLE")&&requestCount==2&&!g_officialUpdateOffer.load()&&
          fixtureClosedHandles==6&&!fixtureCallbackContext,"both routes failed without granting authority");
    check(runManifest(official)==fresh&&requestCount==3,"fresh manual retry recovers after outage");
    auto expiredRoute=stalled;expiredRoute.advanceAtStallMs=41000;
    reset("manifest-total-budget",{expiredRoute});
    bool timedOut=false;
    try{runManifest(official);}catch(const std::exception& e){timedOut=std::string_view(e.what()).starts_with("HTTP request deadline exceeded")||std::string_view(e.what())=="UPDATE_MANIFEST_UNAVAILABLE";}
    check(timedOut&&requestCount==1&&!g_officialUpdateOffer.load(),"route change never resets total deadline");
    auto revoked=full("bad");revoked.onHeaders=[]{fixturePowerRevocations.revoke();};
    reset("manifest-retired-route",{revoked});
    check(rejects("Update manifest check retired by power transition")&&requestCount==1,"no fallback after revocation");
    auto paused=full("bad");paused.onHeaders=[]{g_poolCancel=true;};
    reset("manifest-cancel-route",{paused});
    check(rejects("Update manifest check cancelled")&&requestCount==1,"no fallback on cancellation");
    reset("manifest-custom",{offline});
    bool directFailed=false;
    try{runManifest(foreground);}catch(const std::exception& e){directFailed=std::string_view(e.what()).find("12030")!=std::string_view::npos;}
    check(directFailed&&requestCount==1&&!g_officialUpdateOffer.load(),"no API or trust for unrelated URLs");
    auto redirect=full(fresh.dump());redirect.status=302;
    auto limited=redirect;limited.status=429;
    reset("manifest-redirect",{redirect,limited});
    check(rejects("UPDATE_MANIFEST_UNAVAILABLE")&&!g_officialUpdateOffer.load(),"reject redirect and rate limit even with JSON");
    reset("manifest-corrupt",{bad,full(fresh.dump()),offline,full(payload)});
    check(runManifest(official)==fresh&&requestCount==2,"recover malformed primary");
    const auto pinned=g_officialUpdateOffer.load();
    check(rejects("UPDATE_MANIFEST_INVALID")&&g_officialUpdateOffer.load()==pinned,"malformed API hash preserves prior offer");
    json older=fresh;older["version"]="98.0.0";
    json other=fresh;other["sha256"]=std::string(64,'b');
    reset("manifest-drift",{full(fresh.dump()),full(older.dump()),full(fresh.dump()),offline,full(older.dump()),offline,full(other.dump())});
    check(runManifest(official)==fresh&&requestCount==1,"healthy primary costs one GET");
    check(runManifest(official)==fresh&&requestCount==3,"stale primary falls through");
    const auto saved=g_officialUpdateOffer.load();
    check(rejects("UPDATE_MANIFEST_STALE")&&saved==g_officialUpdateOffer.load(),"no rollback through API");
    check(rejects("UPDATE_MANIFEST_CONFLICT")&&saved==g_officialUpdateOffer.load(),"no same-version hash swap through API");
    const json report={{"status","PASS"},{"checks",checks},{"realNetwork",false},{"actualCheckUpdateHandler",true},{"actualManifestTransport",true}};
    writeText(fixtureRoot/"manifest-serialization.json",report.dump(2));
    std::cout<<"UPDATER_MANIFEST_SERIALIZATION "<<report.dump()<<"\n";return 0;
}

#ifdef YMCC_MANIFEST_LOOPBACK
struct ManifestFixtureSocket {
    SOCKET value=INVALID_SOCKET;
    explicit ManifestFixtureSocket(SOCKET owned):value(owned){}
    ~ManifestFixtureSocket(){reset();}
    ManifestFixtureSocket(const ManifestFixtureSocket&)=delete;
    void reset(){if(value!=INVALID_SOCKET){closesocket(value);value=INVALID_SOCKET;}}
};
static SOCKET manifestAccept(SOCKET listener) {
    fd_set readable;FD_ZERO(&readable);FD_SET(listener,&readable);timeval bound{2,0};
    return select(0,&readable,nullptr,nullptr,&bound)==1?accept(listener,nullptr,nullptr):INVALID_SOCKET;
}
static bool manifestReadRequest(SOCKET peer){
    if(peer==INVALID_SOCKET)return false;
    DWORD timeout=1000;setsockopt(peer,SOL_SOCKET,SO_RCVTIMEO,reinterpret_cast<const char*>(&timeout),sizeof(timeout));
    setsockopt(peer,SOL_SOCKET,SO_SNDTIMEO,reinterpret_cast<const char*>(&timeout),sizeof(timeout));
    char buffer[512];std::string request;const auto deadline=GetTickCount64()+2000;
    while(request.size()<4096&&GetTickCount64()<deadline){
        const int count=recv(peer,buffer,sizeof(buffer),0);if(count<=0)return false;
        request.append(buffer,static_cast<size_t>(count));
        if(request.find("\r\n\r\n")!=std::string::npos)return request.starts_with("GET /manifest HTTP/");
    }
    return false;
}
static bool manifestSend(SOCKET peer,const std::string& value){
    for(size_t offset=0;offset<value.size();){
        const int count=send(peer,value.data()+offset,static_cast<int>(value.size()-offset),0);
        if(count<=0)return false;
        offset+=static_cast<size_t>(count);
    }
    return true;
}
static int updaterManifestLoopback(){
    WSADATA socketData{};check(WSAStartup(MAKEWORD(2,2),&socketData)==0,"Winsock start");
    const struct SocketCleanup {~SocketCleanup(){WSACleanup();}} sockets;
    const std::string payload=R"({"version":"99.0.0","sha256":"fixture-value"})";
    json records=json::array();
    for(const bool stalledBody:{false,true}){
        reset(stalledBody?"real-async-body":"real-async-headers",{});fixtureRegisterPredownload();
        ManifestFixtureSocket listener(socket(AF_INET,SOCK_STREAM,IPPROTO_TCP));
        sockaddr_in bound{};bound.sin_family=AF_INET;bound.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
        check(listener.value!=INVALID_SOCKET&&bind(listener.value,reinterpret_cast<const sockaddr*>(&bound),sizeof(bound))==0&&
              listen(listener.value,1)==0,"fixture listener binds only to loopback");
        int size=sizeof(bound);check(getsockname(listener.value,reinterpret_cast<sockaddr*>(&bound),&size)==0,"fixture listener identity");
        fixtureLoopbackPort=ntohs(bound.sin_port);
        const json input={{"url","http://127.0.0.1:"+std::to_string(fixtureLoopbackPort)+"/manifest"},{"background",!stalledBody}};
        const auto headersBefore=fixtureRealHeaderWaits.load(),bodyBefore=fixtureRealBodyWaits.load();
        const auto headerStartsBefore=fixtureRealHeaderStarts.load(),sendsBefore=fixtureRealSendReturns.load(),callbacksBefore=fixtureRealSendCallbacks.load();
        const auto closesBefore=fixtureRealCloses.load(),finalBefore=fixtureRealFinalCallbacks.load();
        std::promise<std::string> completion;auto done=completion.get_future();
        std::jthread worker([&]{try{runManifest(input);completion.set_value("success");}catch(const std::exception& e){completion.set_value(e.what());}});
        ManifestFixtureSocket peer(manifestAccept(listener.value));
        bool reached=manifestReadRequest(peer.value);
        if(reached&&stalledBody)reached=manifestSend(peer.value,"HTTP/1.1 200 OK\r\nContent-Length: 1024\r\nConnection: close\r\n\r\nx");
        // A peer can receive the wire request before WinHTTP finishes its send callback.
        const auto phase=[&]{return stalledBody?fixtureRealBodyWaits.load()>bodyBefore:fixtureRealSendReturns.load()>sendsBefore;};
        const auto stageDeadline=GetTickCount64()+2000;
        while(reached&&!phase()&&GetTickCount64()<stageDeadline)Sleep(5);
        const bool pending=reached&&phase()&&done.wait_for(std::chrono::milliseconds(100))==std::future_status::timeout;
        const auto began=GetTickCount64();
        {std::lock_guard lock(fixturePowerMutex);++fixturePower.suspendSerial;++fixturePower.publicationRevision;}
        fixturePowerRevocations.revoke();
        const bool retired=done.wait_for(std::chrono::milliseconds(650))==std::future_status::ready;
        const auto elapsed=GetTickCount64()-began;
        // The server stays connected through the measurement and only then falls back to close.
        peer.reset();worker.join();
        const auto result=done.get();
        const auto finalDeadline=GetTickCount64()+2000;
        while(fixtureRealFinalCallbacks.load()==finalBefore&&GetTickCount64()<finalDeadline)Sleep(5);
        std::cout<<"UPDATER_MANIFEST_LOOPBACK_STAGE "<<json{{"phase",stalledBody?"body":"headers"},{"peerAccepted",reached},
            {"phaseEntered",phase()},{"pending",pending},{"retired",retired},{"elapsedMs",elapsed},{"terminal",result},
            {"headerStarts",fixtureRealHeaderStarts.load()-headerStartsBefore},{"headerReturns",fixtureRealHeaderWaits.load()-headersBefore},
            {"sendReturns",fixtureRealSendReturns.load()-sendsBefore},
            {"sendCallbacks",fixtureRealSendCallbacks.load()-callbacksBefore},
            {"handleCloses",fixtureRealCloses.load()-closesBefore},{"finalCallbacks",fixtureRealFinalCallbacks.load()-finalBefore}}.dump()<<'\n';
        check(pending&&retired&&result=="Update manifest check retired by power transition","real pending request retires while peer is still connected");
        check(fixtureRealCloses.load()==closesBefore+3&&fixtureRealFinalCallbacks.load()==finalBefore+1,"real request, connection, session and terminal callback returned");
        std::promise<json> current;auto resultNow=current.get_future();
        g_updateGameObservationTick=GetTickCount64();
        if (!stalledBody) check(policyHandlers.at("app.updatePredownloadActivity")(fixtureIdleActivity())==true,
            "current Ready needs a new background idle receipt");
        std::jthread successor([&]{try{current.set_value(runManifest(input));}catch(...){current.set_exception(std::current_exception());}});
        ManifestFixtureSocket next(manifestAccept(listener.value));
        const bool served=manifestReadRequest(next.value)&&manifestSend(next.value,"HTTP/1.1 200 OK\r\nContent-Length: "+std::to_string(payload.size())+"\r\nConnection: close\r\n\r\n"+payload);
        next.reset();successor.join();
        check(served&&resultNow.get()==json::parse(payload),"current Ready reuses slot with real loopback transport");
        records.push_back({{"phase",stalledBody?"body":"headers"},{"retiredMs",elapsed},{"terminal",result},{"realHandleCloses",3},{"realFinalCallbacks",1},{"currentManifest",true}});
    }
    const json report={{"status","PASS"},{"checks",checks},{"realWinHttp",true},{"syntheticPowerInput",true},{"peer","loopback-only"},{"records",records}};
    writeText(fixtureRoot/"manifest-loopback.json",report.dump(2));std::cout<<"UPDATER_MANIFEST_LOOPBACK "<<report.dump()<<"\n";return 0;
}
#endif

#ifndef YMCC_MANIFEST_LOOPBACK
static void updaterRouteCases() {
    using namespace ymcc::update_download;
    check(raceDelay(1,40000)==15000 && raceDelay(2,40000)==15000 &&
          raceDelay(3,40000)==60000 && raceDelay(4,40000)==180000 &&
          raceDelay(1,81920)==60000,"severe links accelerate only the initial sweep");
    SlowWindow window{1000,0};
    check(!window.sample(15999,100000) && window.sample(16000,600000)==40000,
          "sustained slow stream triggers retest only after fifteen seconds");
    check(!window.sample(31000,600000+slowBps*15),"healthy stream stays on its route");
    check(!winsRace(40000,6000,30000,1800) && winsRace(40000,3000,30000,1500) &&
          !winsRace(40000,3000,30000,2800) &&
          !winsRace(40000,3000,200000,1500),"require meaningful gain over both previous and live rate");
    std::promise<void> cdnStarted;
    auto started=cdnStarted.get_future();
    const auto winner=selectRoute([&](Route node,const auto& stop) {
        if(node==Route::v6) return started.wait_for(std::chrono::seconds(1))==std::future_status::ready;
        cdnStarted.set_value();
        const auto end=std::chrono::steady_clock::now()+std::chrono::seconds(1);
        while(!stop()&&std::chrono::steady_clock::now()<end)std::this_thread::sleep_for(std::chrono::milliseconds(1));
        return false;
    },[]{return false;});
    check(winner==Route::v6,"first complete probe wins even when the preferred CDN is still waiting");
    check(selectRoute([](Route,const auto&){return false;},[]{return false;})==Route::github,"both probes failed, choose official");
    std::atomic<int> sends{0};
    check(selectRoute([&](Route,const auto&){++sends;return true;},[]{return true;})==Route::github && sends==0,
          "cancelled probe selection sends no requests");

    const std::string version=std::to_string(APP_VER_MAJOR)+"."+std::to_string(APP_VER_MINOR)+"."+std::to_string(APP_VER_PATCH+1);
    const std::string payload="0123456789 real hash";
    writeText(fixtureRoot/"route-target.bin",payload);
    const auto hash=sha256File((fixtureRoot/"route-target.bin").wstring());
    const auto official=packageUrl(version),cdn=routeUrl(Route::cdn,official);
    const json offer={{"version",version},{"sha256",hash}};
    const json args={{"url",official},{"version",version},{"sha256",hash},{"operationId","route-fixture"}};
    const auto prepareMirror=[&](const std::string& name,std::vector<Scenario> input) {
        reset(name,std::move(input));
        rememberOfficialUpdateOffer(offer);
        writeText(dataRoot/"update/package.zip.part",payload.substr(0,4));
        writeText(dataRoot/"update/package.zip.part.json",json{{"url",cdn},{"version",version},{"sha256",hash},
            {"etag","\"A\""},{"totalBytes",payload.size()}}.dump());
    };
    const auto packageReady=[&]{return readText(dataRoot/"update/package.zip")==payload;};
    const auto noReadyPublication=[&]{return !fspath::exists(dataRoot/"update/package.zip") &&
        std::none_of(progressEvents.begin(),progressEvents.end(),[](const auto& p){return p["phase"]=="downloaded";});};
    const auto picked=[&](std::initializer_list<std::wstring> expected){return requestHosts==std::vector<std::wstring>(expected);};
    const RouteRequest probe{Route::cdn,true};
    auto sample=full(std::string(probeBytes,'Z'));sample.status=206;
    sample.headers[WINHTTP_QUERY_CONTENT_RANGE]="bytes 0-131071/200000";
    reset("route-probe-valid",{sample});
    const auto noWrite=dataRoot/"update/untouched.part";
    writeText(noWrite,"probe sentinel");
    const auto probeOnce=[&]{return downloadFileAttempt(cdn,noWrite.wstring(),{},GetTickCount64()+probeMs,
        0,{},false,{},2ULL<<30,[]{return false;},&probe);};
    check(probeOnce().ok && cursor==probeBytes && readText(noWrite)=="probe sentinel" && picked({L"cdn.gh-proxy.org"}) &&
        requestHeaders[0].find(L"Range: bytes=0-131071")!=std::wstring::npos,"probe consumes exactly one requested range without touching files");
    check(challenger(Route::v6,0)==Route::cdn && challenger(Route::cdn,1)==Route::cdn &&
          challenger(Route::cdn,2)==Route::backup,"alternate, reconnect, backup");
    for (const auto current : {Route::cdn,Route::v6,Route::backup,Route::github}) {
        for (const auto node : {Route::cdn,Route::v6,Route::backup})
            check(challenger(current,3)==node || challenger(current,4)==node || challenger(current,5)==node,
                  "every slow source can reach all three nodes within three more trials");
    }
    const std::string whole = "head" + std::string(raceBytes,'X') + "end";
    auto piece = full(whole.substr(4,raceBytes));
    piece.status = 206;
    piece.headers[WINHTTP_QUERY_CONTENT_RANGE]="bytes 4-262147/262151";
    for (int variant=0;variant<6;variant++) {
        auto input=piece;
        if (variant==1) input.headers[WINHTTP_QUERY_ETAG]="";
        if (variant==2) input.headers[WINHTTP_QUERY_ETAG]="\"B\"";
        if (variant==3) input.headers[WINHTTP_QUERY_CONTENT_RANGE]="bytes 5-262148/262151";
        if (variant==4) input.headers[WINHTTP_QUERY_CONTENT_RANGE]="bytes 4-262147/262152";
        if (variant==5) input.status=200;
        reset("adaptive-range-"+std::to_string(variant),{input});
        std::string memory;
        RouteRequest range{Route::backup,true,false,0,whole.size(),&memory};
        auto result=downloadFileAttempt(routeUrl(range.route,official),{}, {},GetTickCount64()+raceMs,
            4,"\"A\"",true,{},2ULL<<30,[]{return false;},&range);
        check(result.ok==(variant==0) && memory==(variant?std::string{}:piece.body) &&
              requestHeaders[0].find(L"Range: bytes=4-262147")!=std::wstring::npos &&
              picked({L"gh-proxy.org"}),"exact memory range rejects invalid identity, status and offset");
    }
    reset("adaptive-handoff",{partial(4,whole),partial(4+raceBytes,whole)});
    const auto output=dataRoot/"update/race.part";
    writeText(output,"head");
    RangeRace race;
    race.offset=4;
    race.rate=40000;
    std::promise<std::string> ready;
    race.worker=ready.get_future();
    ready.set_value(piece.body);
    RouteRequest active{Route::cdn};
    active.challenge=[&](uint64_t,uint64_t received,uint64_t,const std::string&){
        return race.poll(1000,received);
    };
    scenarios[0].chunkLimit=8192;
    const auto first=downloadFileAttempt(cdn,output.wstring(),{},0,4,"\"A\"",true,{},2ULL<<30,[]{return false;},&active);
    check(!first.ok && first.win32Error==ERROR_RETRY && first.receivedBytes==4+raceBytes &&
          readText(output)==whole.substr(0,4+raceBytes),"only append non-overlapping winning range");
    RouteRequest switched{Route::backup,false,false,0,whole.size()};
    switched.strictResume=true;
    auto resumed=downloadFileAttempt(routeUrl(switched.route,official),output.wstring(),{},0,first.receivedBytes,
        "\"A\"",true,{},2ULL<<30,[]{return false;},&switched);
    check(resumed.ok && readText(output)==whole,"matching replacement resumes exact contiguous prefix");
    auto lateProbe=sample;lateProbe.readTickMs=probeMs+1;
    reset("route-probe-late-final-byte",{lateProbe});writeText(noWrite,"probe sentinel");
    check(!probeOnce().ok && readText(noWrite)=="probe sentinel" && fixtureClosedHandles==3,
          "a late final probe read cannot win or touch cache");
    auto ignored=full(std::string(probeBytes,'Z'));reset("route-probe-200",{ignored});writeText(noWrite,"probe sentinel");
    check(!probeOnce().ok && cursor==0 && readText(noWrite)=="probe sentinel","probe rejects full 200 before body or cache IO");
    sample.body.resize(probeBytes-1);reset("route-probe-short",{sample});
    check(!probeOnce().ok,"truncated 206 cannot win the probe race");
    auto silentProbe=sample;silentProbe.stallHeaders=true;silentProbe.advanceAtStallMs=probeMs+1;
    reset("route-probe-stalled",{silentProbe});
    const auto probeTimeout=probeOnce();
    check(!probeTimeout.ok && probeTimeout.error.find("phase=headers")!=std::string::npos &&
          fixtureClosedHandles==3 && !fixtureCallbackContext,"silent probe retires at the probe deadline");

    prepareMirror("route-resume-good",{partial(4,payload)});
    fixtureDownloadUpdate(args);
    check(packageReady()&&picked({L"cdn.gh-proxy.org"})&&requestHeaders[0].find(L"Range: bytes=4-")!=std::wstring::npos,
          "matching official offer resumes the same mirror without another probe or official download");
    unsigned sizeCase=0;
    for (const auto& size : std::vector<json>{nullptr,0u,-1,"20",1.5,(2ULL<<30)+1,payload.size()}) {
        auto withSize=offer;
        withSize["packageBytes"]=size;
        prepareMirror("route-sized-"+std::to_string(++sizeCase),{partial(4,payload)});
        rememberOfficialUpdateOffer(withSize);
        std::vector<uint64_t> sizes;
        observedDownloadHashes=&sizes;
        fixtureDownloadUpdate(args);
        observedDownloadHashes=nullptr;
        const bool trusted=size==payload.size();
        const auto expected=trusted ? std::vector<uint64_t>{payload.size()} : std::vector<uint64_t>{4,payload.size()};
        check(packageReady()&&sizes==expected&&requestCount==1&&requestHeaders[0].find(L"Range: bytes=4-")!=std::wstring::npos,
              "only a matching official size skips a short partial prehash; always hash completed bytes");
    }
    prepareMirror("route-size-offline",{});
    writeText(dataRoot/"update/package.zip.part",payload);
    auto staleSize=offer;
    staleSize["packageBytes"]=payload.size()+1;
    rememberOfficialUpdateOffer(staleSize);
    auto localArgs=args;
    localArgs["cacheOnly"]=true;
    fixtureDownloadUpdate(localArgs);
    check(packageReady()&&requestCount==0,"cache-only verifies actual bytes even when an offer overstates size");
    Scenario unavailable;unavailable.status=429;
    prepareMirror("route-429-official",{unavailable,full(payload)});
    fixtureDownloadUpdate(args);
    check(packageReady()&&picked({L"cdn.gh-proxy.org",L"github.com"})&&requestHeaders[1].find(L"Range:")==std::wstring::npos,
          "rate-limited mirror falls back once and does not send the mirror range to GitHub");
    for(const bool stalledBody:{false,true}) {
        auto stalled=partial(4,payload);
        stalled.stallHeaders=!stalledBody;stalled.stallBodyAfter=2;
        stalled.chunkLimit=2;stalled.advanceAtStallMs=idleMs+1;
        auto officialResponse=full(payload);
        officialResponse.onHeaders=[&]{check(noReadyPublication()&&!fspath::exists(dataRoot/"update/package.zip.part")&&
            fixtureClosedHandles==3,"stalled mirror releases its handles and partial before the official transfer");};
        prepareMirror(stalledBody?"route-stalled-body":"route-stalled-headers",{stalled,officialResponse});
        fixtureDownloadUpdate(args);
        const auto failedPhase=stalledBody?"phase=body":"phase=headers";
        check(packageReady()&&picked({L"cdn.gh-proxy.org",L"github.com"})&&fixtureClosedHandles==6&&!fixtureCallbackContext&&
              requestHeaders[1].find(L"Range:")==std::wstring::npos&&
              std::any_of(progressEvents.begin(),progressEvents.end(),[&](const auto& p){
                  return p.value("lastError",std::string{}).find(failedPhase)!=std::string::npos;
              }),"stalled mirror response times out then falls back with no quarantined bytes appended");
    }
    auto drip=partial(4,payload);drip.chunkLimit=1;drip.readTickMs=8000;
    auto dripFallback=full(payload);
    dripFallback.onHeaders=[&]{check(noReadyPublication()&&!fspath::exists(dataRoot/"update/package.zip.part"),
        "slow mirror bytes must be removed before official writes");};
    prepareMirror("route-slow-drip",{drip,dripFallback});
    fixtureDownloadUpdate(args);
    check(packageReady()&&picked({L"cdn.gh-proxy.org",L"github.com"})&&fixtureClosedHandles==6&&
          requestHeaders[1].find(L"Range:")==std::wstring::npos,
          "slow-drip mirror must not keep the transfer indefinitely");
    auto slowOfficial=full(payload);slowOfficial.chunkLimit=1;slowOfficial.readTickMs=8000;
    reset("route-slow-official-control",{slowOfficial});
    fixtureDownloadUpdate(args);
    check(packageReady()&&picked({L"github.com"}),"slow official transport is not subject to mirror throughput policy");
    const std::string sustained(3*mirrorProgressBytes+17,'m');
    auto slowHealthy=full(sustained);slowHealthy.chunkLimit=mirrorProgressBytes;slowHealthy.readTickMs=mirrorProgressMs*2/3;
    reset("route-sustained-mirror-control",{slowHealthy});
    const auto sustainedPath=dataRoot/"update/sustained.part";
    const RouteRequest mirror{Route::cdn};
    check(downloadFileAttempt(cdn,sustainedPath.wstring(),{},0,0,{},false,{},2ULL<<30,[]{return false;},&mirror).ok &&
          readText(sustainedPath)==sustained&&picked({L"cdn.gh-proxy.org"}),
          "slow mirror renews only from real progress and may finish with a small tail");
    // A late disconnect must not cost a complete package download.
    const auto large=std::string(3*1024*1024,'P')+"final";
    writeText(fixtureRoot/"peak-target.bin",large);
    const auto largeHash=sha256File((fixtureRoot/"peak-target.bin").wstring());
    auto largeArgs=args;
    largeArgs["sha256"]=largeHash;
    const size_t saved=1024*1024, cutoff=saved+65536;
    {
        auto silent=partial(saved,large);silent.stallHeaders=true;silent.advanceAtStallMs=firstPackageByteMs+1;
        reset("stalled-resume-auto-proxy",{silent,partial(saved,large)});
        rememberOfficialUpdateOffer(json{{"version",version},{"sha256",largeHash},{"packageBytes",large.size()}},true);
        writeText(dataRoot/"update/package.zip.part",large.substr(0,saved));
        writeText(dataRoot/"update/package.zip.part.json",json{{"url",cdn},{"version",version},{"sha256",largeHash},
            {"etag","\"A\""},{"totalBytes",large.size()}}.dump());
        fixtureDownloadUpdate(largeArgs);
        check(requestCount==2&&lastAccessType==WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY&&
              requestHeaders[1].find(L"Range: bytes=1048576-")!=std::wstring::npos&&
              requestHeaders[1].find(L"If-Range: \"A\"")!=std::wstring::npos&&
              readText(dataRoot/"update/package.zip")==large,
              "stalled first hop changes proxy mode once and keeps the verified range identity");
    }
    {
        auto refused=full("");refused.sendError=ERROR_WINHTTP_CANNOT_CONNECT;
        reset("package-send-refused",{refused});
        const RouteRequest mirror{Route::cdn};
        const auto failed=downloadFileAttempt(cdn,(dataRoot/"update/test.part").wstring(),{},0,0,{},false,{},2ULL<<30,[]{return false;},&mirror);
        check(!failed.ok&&failed.retryable&&failed.win32Error==ERROR_WINHTTP_CANNOT_CONNECT&&
              fixtureClosedHandles==3&&!fixtureCallbackContext,"ZIP send 12029 must not be mislabeled as a generic connection reset");
    }
    for(bool refused:{false,true}) for(const int mode:{0,1,2}) {
        auto silent=partial(saved,large);
        if(refused)silent.sendError=ERROR_WINHTTP_CANNOT_CONNECT;
        else {silent.stallHeaders=true;silent.advanceAtStallMs=firstPackageByteMs+1;}
        auto alternative=mode==1 ? silent : partial(saved,large,mode==2?"\"B\"":"\"A\"");
        const auto prefix=large.substr(0,saved);
        const auto meta=json{{"url",cdn},{"version",version},{"sha256",largeHash},
            {"etag","\"A\""},{"totalBytes",large.size()}}.dump();
        reset((refused?"double-refusal-prefix-":"double-stall-prefix-")+std::to_string(mode),{silent,silent,alternative,full(large)});
        const auto partPath=dataRoot/"update/package.zip.part";
        const auto metaPath=dataRoot/"update/package.zip.part.json";
        bool preserved=false;
        if(mode!=1)scenarios[2].onHeaders=[&]{preserved=fspath::exists(partPath)&&readText(partPath)==prefix &&
            json::parse(readText(metaPath)).at("url")==cdn;};
        rememberOfficialUpdateOffer(json{{"version",version},{"sha256",largeHash},{"packageBytes",large.size()}},true);
        writeText(partPath,prefix);writeText(metaPath,meta);
        bool stopped=false;
        try{fixtureDownloadUpdate(largeArgs);}catch(const std::exception&){stopped=true;}
        check(requestCount>=3&&requestHosts[2]==L"github.com"&&
              requestHeaders[2].find(L"Range: bytes=1048576-")!=std::wstring::npos&&
              requestHeaders[2].find(L"If-Range: \"A\"")!=std::wstring::npos,
              "two silent mirror modes retain exact Range and If-Range on official fallback");
        if(mode==1){
            check(stopped&&requestCount==3&&readText(partPath)==prefix&&
                  json::parse(readText(metaPath)).at("url")==cdn&&noReadyPublication()&&
                  g_updateDownloadControl.status().operation.empty(),
                  "total outage retains the prior owner and bytes for a later round");
        }else{
            check(!stopped&&preserved&&requestCount==(mode==2?4:3)&&
                  (mode!=2 || (requestHosts[3]==L"github.com"&&requestHeaders[3].find(L"Range:")==std::wstring::npos))&&
                  readText(dataRoot/"update/package.zip")==large,
                  "only matching official 206 appends; changed ETag starts clean and verifies full bytes");
        }
    }
    // An HTTP service outage says nothing about the already validated bytes.
    // Exercise both directions: official accepts the range, or also goes down.
    for(const int status:{408,425,429,500,502,503,504}) for(bool down:{false,true}){
        auto outage=full("");outage.status=status;
        auto fallback=down?outage:partial(saved,large);
        reset("http-outage-prefix-"+std::to_string(status)+(down?"-down":"-recover"),{outage,fallback});
        const auto partPath=dataRoot/"update/package.zip.part";
        const auto metaPath=dataRoot/"update/package.zip.part.json";
        const auto prefix=large.substr(0,saved);
        const auto meta=json{{"url",cdn},{"version",version},{"sha256",largeHash},
            {"etag","\"A\""},{"totalBytes",large.size()}};
        rememberOfficialUpdateOffer(json{{"version",version},{"sha256",largeHash},{"packageBytes",large.size()}},true);
        writeText(partPath,prefix);writeText(metaPath,meta.dump());
        bool stopped=false;
        try{fixtureDownloadUpdate(largeArgs);}catch(const std::exception&){stopped=true;}
        check(picked({L"cdn.gh-proxy.org",L"github.com"})&&
              requestHeaders[1].find(L"Range: bytes=1048576-")!=std::wstring::npos&&
              requestHeaders[1].find(L"If-Range: \"A\"")!=std::wstring::npos,
              "mirror HTTP outage must not discard a validated prefix before official Range admission");
        check(down?(stopped&&noReadyPublication()&&readText(partPath)==prefix&&json::parse(readText(metaPath))==meta):
              (!stopped&&readText(dataRoot/"update/package.zip")==large),
              "HTTP outage either preserves the source and exact bytes or verifies the official result");
        check(fixtureClosedHandles==6&&!fixtureCallbackContext&&g_updateDownloadControl.status().operation.empty(),
              "HTTP fallback leaked a download owner");
    }
    auto dropped=partial(saved,large);
    dropped.failAfter=cutoff-saved;
    for (bool stale:{false,true}) {
        auto replacement=partial(cutoff,large,stale?"\"B\"":"\"A\"");
        reset(stale?"peak-refused":"peak-recovered",{dropped,replacement,partial(cutoff,large)});
        rememberOfficialUpdateOffer(json{{"version",version},{"sha256",largeHash},{"packageBytes",large.size()}});
        writeText(dataRoot/"update/package.zip.part",large.substr(0,saved));
        writeText(dataRoot/"update/package.zip.part.json",json{{"url",cdn},{"version",version},{"sha256",largeHash},
            {"etag","\"A\""},{"totalBytes",large.size()}}.dump());
        fixtureDownloadUpdate(largeArgs);
        check(requestCount==(stale?3:2) && requestHosts[1]==L"v6.gh-proxy.org" &&
              requestHeaders[1].find(L"Range: bytes=1114112-")!=std::wstring::npos &&
              requestHeaders[1].find(L"If-Range: \"A\"")!=std::wstring::npos &&
              (!stale || (requestHosts[2]==L"cdn.gh-proxy.org" && requestHeaders[2].find(L"Range: bytes=1114112-")!=std::wstring::npos)) &&
              readText(dataRoot/"update/package.zip")==large,"late disconnect preserves exact prefix on failover or rejected ETag");
    }
    auto interrupted=partial(4,payload);interrupted.failAfter=3;
    prepareMirror("route-connection-lost",{interrupted,full(payload)});
    fixtureDownloadUpdate(args);
    check(packageReady()&&picked({L"cdn.gh-proxy.org",L"github.com"})&&fixtureClosedHandles==6&&
          requestHeaders[1].find(L"Range:")==std::wstring::npos&&requestHeaders[1].find(L"If-Range:")==std::wstring::npos,
          "connection loss after partial writes switches to a fresh official request");
    auto bad=payload;bad.replace(4,bad.size()-4,bad.size()-4,'?');
    prepareMirror("route-bad-hash",{partial(4,bad),full(payload)});
    fixtureDownloadUpdate(args);
    check(packageReady()&&picked({L"cdn.gh-proxy.org",L"github.com"})&&requestHeaders[1].find(L"If-Range:")==std::wstring::npos&&
        std::count_if(progressEvents.begin(),progressEvents.end(),[](const auto& p){return p["phase"]=="downloaded";})==1,
        "mirror bytes with the wrong hash never publish and trigger a clean official fallback");
    prepareMirror("route-both-sources-corrupt",{partial(4,bad),full(bad),full(bad),full(bad)});
    bool corruptRejected=false;try{fixtureDownloadUpdate(args);}catch(const std::exception& e){corruptRejected=std::string(e.what()).find("Checksum mismatch")!=std::string::npos;}
    check(corruptRejected&&noReadyPublication()&&picked({L"cdn.gh-proxy.org",L"github.com",L"github.com",L"github.com"})&&
          fixtureClosedHandles==12&&!fixtureCallbackContext&&g_updateDownloadControl.status().operation.empty(),
          "bad hashes on both routes exhaust the bounded retry budget without publishing any package");
    prepareMirror("route-local-metadata-failure",{partial(4,payload)});failMetadataWrite=2;
    bool diskRejected=false;try{fixtureDownloadUpdate(args);}catch(const std::exception& e){diskRejected=std::string(e.what()).find("metadata")!=std::string::npos;}
    check(diskRejected&&noReadyPublication()&&picked({L"cdn.gh-proxy.org"})&&fixtureClosedHandles==3&&!fixtureCallbackContext&&
          readText(dataRoot/"update/package.zip.part")==payload.substr(0,4),"local metadata failure preserves the partial and does not trigger network fallback");
    prepareMirror("route-resume-200",{full(payload),full(payload)});
    fixtureDownloadUpdate(args);
    check(packageReady()&&picked({L"cdn.gh-proxy.org",L"cdn.gh-proxy.org"})&&requestHeaders[1].find(L"Range:")==std::wstring::npos,
          "mirror 200 during resume restarts once from zero without appending or switching prematurely");
    auto changedLength=partial(4,payload+"x");
    prepareMirror("route-resume-total-changed",{changedLength,full(payload)});
    fixtureDownloadUpdate(args);
    check(packageReady()&&picked({L"cdn.gh-proxy.org",L"cdn.gh-proxy.org"})&&
          requestHeaders[1].find(L"Range:")==std::wstring::npos,
          "changed mirror total restarts from zero before appending");
    auto wrongRange=partial(5,payload);
    prepareMirror("route-mirror-wrong-range",{wrongRange,wrongRange,full(payload)});
    fixtureDownloadUpdate(args);
    check(packageReady()&&picked({L"cdn.gh-proxy.org",L"cdn.gh-proxy.org",L"github.com"})&&
          requestHeaders[1].find(L"Range:")==std::wstring::npos&&requestHeaders[2].find(L"Range:")==std::wstring::npos,
          "a mirror with an invalid range cannot append and falls back after a single clean restart");
    auto background=args;background["background"]=true;
    for(const bool next:{false,true}) {
        auto stop=unavailable;
        stop.onHeaders=[&]{if(next) rememberOfficialUpdateOffer({{"version",std::to_string(APP_VER_MAJOR+1)+".0.0"},{"sha256",hash}});
                          else g_updateGameDetected=true;};
        prepareMirror(next?"route-successor-before-fallback":"route-game-before-fallback",{stop});
        bool rejected=false;try{fixtureDownloadUpdate(background);}catch(...){rejected=true;}
        check(rejected&&picked({L"cdn.gh-proxy.org"})&&!fspath::exists(dataRoot/"update/package.zip")&&
              readText(dataRoot/"update/package.zip.part")==payload.substr(0,4),"game or successor before fallback keeps the partial and sends no GitHub request");
    }
    prepareMirror("route-without-offer",{full(payload)});g_officialUpdateOffer.store(nullptr);
    fixtureDownloadUpdate(args);
    check(packageReady()&&picked({L"github.com"}),"writable cache cannot authorize a mirror without a trusted manifest");
    reset("route-foreign-input",{});auto foreign=args;foreign["url"]="https://not-a-release.invalid/YeManCC.zip";
    bool foreignDenied=false;try{fixtureDownloadUpdate(foreign);}catch(...){foreignDenied=true;}
    check(foreignDenied&&requestCount==0,"arbitrary package URL is rejected without network traffic");
    Scenario redirect;redirect.status=302;
    redirect.headers[WINHTTP_QUERY_LOCATION]="https://release-assets.githubusercontent.com/path?session=fixture-secret";
    prepareMirror("route-mirror-redirect-forbidden",{redirect,full(payload)});
    fixtureDownloadUpdate(args);
    check(packageReady()&&picked({L"cdn.gh-proxy.org",L"github.com"})&&requestHeaders[1].find(L"Range:")==std::wstring::npos,
          "even an official asset URL in a mirror redirect is rejected; a fresh request starts at the official release");
    reset("route-official-asset-redirect",{redirect,full(payload)});fixtureDownloadUpdate(args);
    check(packageReady()&&picked({L"github.com",L"release-assets.githubusercontent.com"})&&
          progressEvents.back()["url"]==official,"official CDN redirect remains valid without storing its signed query");
    for(const auto* target:{"https://release-assets.githubusercontent.com.evil.invalid/q","http://release-assets.githubusercontent.com/q",
                             "https://release-assets.githubusercontent.com@evil.invalid/q"}){
        redirect.headers[WINHTTP_QUERY_LOCATION]=target;
        reset("route-redirect-invalid-"+std::to_string(checks),{redirect});
        bool blocked=false;try{fixtureDownloadUpdate(args);}catch(...){blocked=true;}
        check(blocked&&picked({L"github.com"}),"unapproved, credentialed or downgraded redirect is never contacted");
    }
    // Field case: the manifest succeeded but the GitHub ZIP reset before
    // headers in both Windows modes. Probe failures and an old zero-byte
    // official sidecar must not force three attempts on the same host.
    {
        auto resetSend=full("");resetSend.sendError=ERROR_WINHTTP_CONNECTION_ERROR;
        auto timeout=full("");timeout.sendError=ERROR_WINHTTP_TIMEOUT;
        auto tls=full("");tls.sendError=ERROR_WINHTTP_SECURE_FAILURE;
        const auto seedOfficial=[&](size_t n){
            if(n)writeText(dataRoot/"update/package.zip.part",payload.substr(0,n));
            writeText(dataRoot/"update/package.zip.part.json",json{{"url",official},{"version",version},
                {"sha256",hash},{"etag","\"A\""},{"totalBytes",payload.size()}}.dump());
        };
        for(int mode=0;mode<3;++mode){
            reset("zip-two-modes-"+std::to_string(mode),{resetSend,resetSend,full(payload)});
            if(mode==0)failInitialProbes=2;
            else seedOfficial(0);
            if(mode==2)onFixtureSleep=[&]{rememberOfficialUpdateOffer(offer,true);};
            else rememberOfficialUpdateOffer(offer,mode==0);
            g_updateGameDetected=true; // manual dispatch must still recover
            fixtureTransferRows=json::array();
            fixtureDownloadUpdate(args);
            check(picked({L"github.com",L"github.com",L"gh-proxy.org"})&&packageReady()&&
                !failInitialProbes.load()&&requestHeaders[2].find(L"Range:")==std::wstring::npos&&
                fixtureClosedHandles==9&&!fixtureCallbackContext&&g_updateDownloadControl.status().operation.empty(),
                "two official pre-header resets must reach a different approved ZIP host");
            check(fixtureTransferRows[0]["proxyMode"]!=fixtureTransferRows[1]["proxyMode"]&&
                fixtureTransferRows[1]["outcome"]=="attempt-ended"&&fixtureTransferRows[2]["route"]==3&&
                fixtureTransferEnd.at("outcome")=="package-verified","actual alternate route recorded separately from proxy changes");
        }
        for(int mode=0;mode<5;++mode){
            reset("zip-boundary-"+std::to_string(mode),{mode==3?tls:mode==4?unavailable:resetSend,resetSend,full(payload)});
            seedOfficial(0);
            if(mode)rememberOfficialUpdateOffer(offer,true);
            if(mode==1)onFixtureSleep=[]{fixtureTick+=3600001;};
            if(mode==2)onFixtureSleep=[&]{rememberOfficialUpdateOffer(json{{"version",version},{"sha256",std::string(64,'b')}});};
            fixtureDownloadUpdate(args);
            check(packageReady()&&picked({L"github.com",L"github.com",L"github.com"}),
                "missing, expired or replaced offer, TLS and HTTP failures cannot authorize a new mirror");
        }
        for(int mode=0;mode<3;++mode){
            auto backup=mode==0?resetSend:mode==1?full("not the release"):full(payload);
            if(mode==2){backup.stallHeaders=true;backup.advanceAtStallMs=probeMs+1;}
            reset("zip-backup-failed-"+std::to_string(mode),{resetSend,timeout,backup,mode?full(payload):timeout});
            seedOfficial(0);rememberOfficialUpdateOffer(offer,true);
            fixtureTransferRows=json::array();bool failed=false;
            try{fixtureDownloadUpdate(args);}catch(const std::exception&){failed=true;}
            check(picked({L"github.com",L"github.com",L"gh-proxy.org",L"github.com"})&&failed==(mode==0)&&
                fixtureClosedHandles==12&&!fixtureCallbackContext&&g_updateDownloadControl.status().operation.empty()&&
                (failed?noReadyPublication():packageReady()),"one detour only, official last chance, no unverified publish");
            if(!mode)check(fixtureTransferRows[3]["outcome"]=="attempt-ended"&&
                fixtureTransferRows[3]["code"]==ERROR_WINHTTP_TIMEOUT,"final outage must not claim another switch");
            if(mode==1)check(fixtureTransferEnd.at("packageMismatchV1")==json::array({1,3}),
                "corrupt alternate ZIP cannot publish before fresh official verification");
        }
        for(bool changed:{false,true}){
            auto response=partial(4,payload,changed?"\"B\"":"\"A\"");
            response.onHeaders=[&]{check(readText(dataRoot/"update/package.zip.part")==payload.substr(0,4)&&
                json::parse(readText(dataRoot/"update/package.zip.part.json")).at("url")==official,
                "official prefix is not relabeled before exact range acceptance");};
            reset(changed?"zip-prefix-reject":"zip-prefix-accept",{timeout,resetSend,response,partial(4,payload)});
            seedOfficial(4);rememberOfficialUpdateOffer(offer,true);
            fixtureDownloadUpdate(args);
            check(requestCount==(changed?4:3)&&requestHosts[2]==L"gh-proxy.org"&&
                requestHeaders[2].find(L"Range: bytes=4-")!=std::wstring::npos&&
                requestHeaders[2].find(L"If-Range: \"A\"")!=std::wstring::npos&&packageReady()&&
                (!changed||(requestHosts[3]==L"github.com"&&requestHeaders[3].find(L"Range: bytes=4-")!=std::wstring::npos)),
                "strict alternate Range keeps original official bytes and identity on rejection");
        }
        for(bool offline:{false,true}){
            // An accepted alternate 206 can still die before the first
            // byte. Do not discard the user's earlier official prefix.
            auto cut=partial(4,payload);cut.failAfter=0;
            reset(offline?"zip-body-down":"zip-body-return",{resetSend,timeout,cut,offline?timeout:partial(4,payload)});
            seedOfficial(4);rememberOfficialUpdateOffer(offer,true);
            bool failed=false;
            try{fixtureDownloadUpdate(args);}catch(const std::exception&){failed=true;}
            check(picked({L"github.com",L"github.com",L"gh-proxy.org",L"github.com"})&&
                requestHeaders[3].find(L"Range: bytes=4-")!=std::wstring::npos&&
                requestHeaders[3].find(L"If-Range: \"A\"")!=std::wstring::npos&&failed==offline&&
                (offline?(noReadyPublication()&&readText(dataRoot/"update/package.zip.part")==payload.substr(0,4)):packageReady()),
                "accepted backup headers then reset must retain prefix on the last official attempt");
        }
        // A reset on GitHub's signed asset must not disclose that URL.
        redirect.headers[WINHTTP_QUERY_LOCATION]="https://release-assets.githubusercontent.com/path?session=fixture-secret";
        auto deadline=full("");deadline.stallHeaders=true;deadline.advanceAtStallMs=firstPackageByteMs+1;
        reset("zip-asset-deadline",{redirect,resetSend,deadline,full(payload)});
        seedOfficial(0);rememberOfficialUpdateOffer(offer,true);fixtureTransferRows=json::array();
        fixtureDownloadUpdate(args);
        check(picked({L"github.com",L"release-assets.githubusercontent.com",L"github.com",L"gh-proxy.org"})&&
              packageReady()&&fixtureTransferRows[1]["code"]==ERROR_WINHTTP_TIMEOUT&&
              progressEvents.back().at("url")==routeUrl(Route::backup,official)&&
              fixtureTransferRows.dump().find("fixture-secret")==std::string::npos,
              "redirect reset and real header deadline change host using only the canonical public package URL");
        reset("zip-background-game-hold",{resetSend,resetSend,full(payload)});
        seedOfficial(0);rememberOfficialUpdateOffer(offer,true);
        onFixtureSleep=[]{g_updateGameDetected=true;};
        bool held=false;try{fixtureDownloadUpdate(background);}catch(const std::exception&){held=true;}
        check(held&&requestCount==1&&noReadyPublication()&&g_updateDownloadControl.status().operation.empty(),
              "background game hold still retires the retry before mirror admission");
        fixtureTransferRows=nullptr;
    }
    prepareMirror("route-sticky-official",{unavailable,unavailable,unavailable,unavailable});
    bool capped=false;try{fixtureDownloadUpdate(args);}catch(...){capped=true;}
    check(capped&&picked({L"cdn.gh-proxy.org",L"github.com",L"github.com",L"github.com"}),
          "failing sources exhaust the official attempt budget without looping back to the mirror");
    scenarios={full(payload)};requestCount=cursor=0;requestHeaders.clear();requestHosts.clear();
    fixtureDownloadUpdate(args);
    check(packageReady()&&picked({L"github.com"}),"official fallback stays selected even without any written bytes");

    fixtureRegisterPredownload();
    json stormRows=json::array();
    const auto newVersion=std::to_string(APP_VER_MAJOR+1)+".0.0";
    const auto newPayload=payload+" successor";
    writeText(fixtureRoot/"route-successor.bin",newPayload);
    const auto newHash=sha256File((fixtureRoot/"route-successor.bin").wstring());
    constexpr size_t contenders=32;
    enum class Storm { normal, corruptThenFallback, bothCorrupt, newerOffer, game, silentBody, connectionLost };
    constexpr std::array<const char*,7> stormNames{"normal","mirror-corrupt","both-corrupt","newer-offer","game-pause","silent-body","connection-lost"};
    for (const auto storm:{Storm::normal,Storm::corruptThenFallback,Storm::bothCorrupt,Storm::newerOffer,Storm::game,Storm::silentBody,Storm::connectionLost}) {
        const auto sequence=static_cast<int>(storm);
        const auto activeBackground=storm==Storm::normal||storm==Storm::newerOffer||storm==Storm::game;
        const auto fallsBack=storm==Storm::corruptThenFallback||storm==Storm::silentBody||storm==Storm::connectionLost;
        auto ownerArgs=args;ownerArgs["background"]=activeBackground;
        ownerArgs["operationId"]="route-storm-owner-"+std::to_string(sequence);
        std::promise<void> entered,unblock,startBurst;
        auto waitEntered=entered.get_future(), waitUnblock=unblock.get_future();
        auto burst=startBurst.get_future().share();
        auto first=partial(4,storm==Storm::normal?payload:bad);
        if (storm==Storm::silentBody) {first.chunkLimit=2;first.stallBodyAfter=2;first.advanceAtStallMs=idleMs+1;}
        if (storm==Storm::connectionLost) first.failAfter=3;
        first.onHeaders=[&]{entered.set_value();
            if(waitUnblock.wait_for(std::chrono::seconds(8))!=std::future_status::ready)
                throw std::runtime_error("route storm gate expired");};
        std::vector<Scenario> network{first};
        if (fallsBack) network.push_back(full(payload));
        if (storm==Storm::bothCorrupt) for(int n=0;n<3;++n)network.push_back(full(bad));
        prepareMirror("route-storm-"+std::to_string(sequence),std::move(network));
        const auto metaPath=dataRoot/"update/package.zip.part.json";
        const auto partialPath=dataRoot/"update/package.zip.part";
        std::string terminal;
        std::jthread owner([&]{try{fixtureDownloadUpdate(ownerArgs);}catch(const std::exception& e){terminal=e.what();}});
        const bool reached=waitEntered.wait_for(std::chrono::seconds(2))==std::future_status::ready;
        std::array<std::string,contenders> outcomes;
        std::vector<std::jthread> burstThreads;
        const auto beforeMeta=reached?readText(metaPath):std::string{};
        const auto beforeProgress=reached?progressEvents.size():0;
        if (reached) for(size_t i=0;i<contenders;++i) burstThreads.emplace_back([&,i]{
            if (burst.wait_for(std::chrono::seconds(4))!=std::future_status::ready) {outcomes[i]="burst start timeout";return;}
            try {
                auto other=args;
                other["operationId"]="route-storm-contender-"+std::to_string(i);
                other["background"]=!activeBackground;
                switch(i%7) {
                case 1:other["version"]=newVersion;other["sha256"]=newHash;other["url"]=packageUrl(newVersion);break;
                case 2:other["sha256"]="invalid-hash";break;
                case 3:other["cacheOnly"]=true;break;
                case 4:outcomes[i]=fixtureClearCache(fixturePolicyWrite(other)).value("busy",false)?"busy":"accepted";return;
                case 5:other["sha256"]="invalid-hash";[[fallthrough]];
                case 6:fixtureInstallAdmission(fixturePolicyWrite(other));outcomes[i]="accepted";return;
                }
                fixtureDownloadUpdate(other);outcomes[i]="accepted";
            } catch(const std::exception& e) {outcomes[i]=e.what();}
        });
        startBurst.set_value();
        for(auto& thread:burstThreads)thread.join();
        const bool singleOwner=reached&&std::all_of(outcomes.begin(),outcomes.end(),[](const auto& outcome){
            return outcome=="busy"||outcome=="Another update operation is already in progress";});
        const bool unchanged=reached&&requestCount==1&&progressEvents.size()==beforeProgress&&
            g_updateDownloadControl.status().operation==ownerArgs["operationId"].get<std::string>()&&readText(metaPath)==beforeMeta&&
            readText(partialPath)==payload.substr(0,4)&&noReadyPublication();
        if (storm==Storm::newerOffer) rememberOfficialUpdateOffer({{"version",newVersion},{"sha256",newHash}});
        if (storm==Storm::game) g_updateGameDetected=true;
        unblock.set_value();owner.join();
        check(singleOwner&&unchanged,("concurrent download, cache-only, install and clear cannot write over the active owner (round "+std::to_string(sequence)+")").c_str());
        check(g_updateDownloadControl.status().operation.empty()&&!fixtureCallbackContext&&fixtureClosedHandles==3*requestCount,
              "storm returns every handle and the update lease");
        if (storm==Storm::normal||fallsBack) {
            check(terminal.empty()&&packageReady()&&requestCount==(fallsBack?2u:1u)&&
                  std::count_if(progressEvents.begin(),progressEvents.end(),[](const auto& p){return p["phase"]=="downloaded";})==1&&
                  (!fallsBack||(picked({L"cdn.gh-proxy.org",L"github.com"})&&requestHeaders[1].find(L"Range:")==std::wstring::npos)),
                  "storm leaves exactly one verified winner without appending across sources");
            fixtureDownloadUpdate(args);
            check(requestCount==(fallsBack?2u:1u)&&packageReady(),"losing caller reuses the verified package offline on retry");
        } else {
            check(!terminal.empty()&&noReadyPublication()&&requestCount==(storm==Storm::bothCorrupt?4u:1u),
                  "failed or superseded owner publishes nothing ready and uses bounded requests");
            scenarios.clear();requestCount=cursor=0;requestHeaders.clear();requestHosts.clear();g_updateGameDetected=false;
            auto retry=ownerArgs;retry["operationId"]="route-storm-recovery-"+std::to_string(sequence);
            if (storm==Storm::newerOffer) {
                check(readText(partialPath)==payload.substr(0,4),"superseding signal preserves only the interrupted old prefix");
                // A restart loses the in-memory mirror offer but not obsolete disk state.
                g_officialUpdateOffer.store(nullptr);
                retry["version"]=newVersion;retry["sha256"]=newHash;retry["url"]=packageUrl(newVersion);
                scenarios={full(newPayload)};fixtureDownloadUpdate(retry);
                check(picked({L"github.com"})&&requestHeaders[0].find(L"Range:")==std::wstring::npos&&
                      readText(dataRoot/"update/package.zip")==newPayload,"successor under restart discards the old identity and installs no stale bytes");
            } else if (storm==Storm::game) {
                check(readText(partialPath)==payload.substr(0,4),"game pause keeps prior same-source data");
                scenarios={partial(4,payload)};fixtureDownloadUpdate(retry);
                check(picked({L"cdn.gh-proxy.org"})&&requestHeaders[0].find(L"Range: bytes=4-")!=std::wstring::npos&&packageReady(),
                      "background game pause recovers from the same trusted mirror when idle");
            } else {
                scenarios={full(payload)};fixtureDownloadUpdate(retry);
                check(picked({L"github.com"})&&packageReady(),"next healthy round recovers from persistent official route after both bad sources");
            }
        }
        stormRows.push_back({{"scenario",stormNames[sequence]},{"contention",contenders},{"singleWriter",singleOwner&&unchanged},{"recovered",true}});
    }
    const json stormReport={{"status","PASS"},{"rounds",stormRows},{"totalContenders",stormRows.size()*contenders},
        {"productionDownloadHandler",true},{"productionInstallAdmission",true},{"realNetwork",false},{"actualInstall",false}};
    writeText(fixtureRoot/"route-storm.json",stormReport.dump(2));
    std::cout<<"UPDATER_ROUTE_STORM "<<stormReport.dump()<<"\n";
}
#endif

int wmain(int argc, wchar_t** argv) {
    try {
#ifdef YMCC_MANIFEST_LOOPBACK
        if(argc!=3||std::wstring(argv[2])!=L"--manifest-loopback")throw std::runtime_error("LOOPBACK_MODE_REQUIRED");
#else
        if (argc<2 || argc>4 || (argc>=3 && std::wstring(argv[2])!=L"--config-storm" && !(argc==3&&(std::wstring(argv[2])==L"--weak-network"||std::wstring(argv[2])==L"--manifest-serialization"))))
            throw std::runtime_error("UNIQUE_FIXTURE_ROOT_REQUIRED");
#endif
        fixtureRoot = fspath::absolute(argv[1]);
        wchar_t ownExe[32768]{};if(!GetModuleFileNameW(nullptr,ownExe,32768))throw std::runtime_error("FIXTURE_EXE_IDENTITY_MISSING");fixtureExe=ownExe;
        if (fspath::exists(fixtureRoot)) throw std::runtime_error("FIXTURE_ROOT_ALREADY_EXISTS");
        fspath::create_directories(fixtureRoot);
#ifdef YMCC_MANIFEST_LOOPBACK
        return updaterManifestLoopback();
#else
        if((argc==3||argc==4)&&std::wstring(argv[2])==L"--config-storm")return updaterConfigStorm(argc==4?W2U(argv[3]):std::string{});
        if(argc==3&&std::wstring(argv[2])==L"--weak-network")return updaterWeakNetwork();
        if(argc==3&&std::wstring(argv[2])==L"--manifest-serialization")return updaterManifestSerialization();
        updaterRouteCases();
        using namespace ymcc::update_download;
        uint64_t number = 0;
        check(parseUnsigned64("4294967297",number) && number == 4294967297ULL,"64-bit length above 4 GiB");
        check(parseUnsigned64("18446744073709551615",number) && number == UINT64_MAX,"full uint64 range");
        for (const std::string bad : {"","-1","+1"," 1","1 ","1.5","18446744073709551616","1\r\nRange: bytes=0-"})
            check(!parseUnsigned64(bad,number),"invalid/overflow unsigned length rejected");
        ContentRange range;
        check(parseContentRange("bytes 4294967296-4294967300/5000000000",range) && range.total==5000000000ULL,"large range uses 64-bit offsets");
        check(parseContentRange("bytes */0",range) && range.unsatisfied,"empty unsatisfied response parsed");
        for (const std::string bad : {"bytes +1-2/3","bytes -1-2/3","bytes 0-3/3","bytes 3-2/4","bytes */*","bytes 0-0/0","bytes 0-1/-1","bytes 0-1/3/4"})
            check(!parseContentRange(bad,range),"malformed/out-of-bounds range rejected");
        check(resumeValidator("\"A\"")=="\"A\"","strong ETag preserved");
        for (const std::string weak : {"W/\"A\"","not-quoted","\"a\r\nb\"","\"a b\""}) check(resumeValidator(weak).empty(),"weak/unsafe ETag not sent as If-Range");
        check(evaluateResponse(200,0,"5000000000","","identity","","").totalBytes==5000000000ULL,"200 total is not truncated to DWORD");
        check(evaluateResponse(206,4294967296ULL,"4","bytes 4294967296-4294967299/5000000000","","","").bodyEnd==4294967300ULL,"large resumed segment bound");
        check(evaluateResponse(200,4,"8","","","","").restartRequired,"ignored range requires clean restart");
        check(!evaluateResponse(206,4,"4","bytes 4-7/8","gzip","","").accepted,"compressed partial response rejected");
        check(!evaluateResponse(206,4,"3","bytes 4-7/8","","","").accepted,"mismatched range length rejected");
        check(!evaluateResponse(206,4,"4","bytes 4-7/*","","","").accepted,"unknown resumed total refused safely");
        check(!evaluateResponse(206,4,"4","bytes 4-7/8","","\"A\"","\"B\"").accepted,"changed entity rejected before append");
        check(evaluateResponse(416,8,"","bytes */8","","","").alreadyComplete,"matching 416 only allows later SHA proof");
        check(evaluateResponse(416,8,"","bytes */9","","","").restartRequired,"wrong 416 cannot authenticate cached file");
        check(!evaluateResponse(206,0,"4","bytes 1-4/8","","","").restartRequired,"malformed fresh response stops instead of infinite clean-restart loop");
        const std::string payload="INERT ZIP-LIKE PAYLOAD NEVER EXECUTED";
        writeText(fixtureRoot/"expected.bin",payload); const auto sha=sha256File((fixtureRoot/"expected.bin").wstring());
        const auto fixtureVersion=[](int offset){return std::to_string(APP_VER_MAJOR)+"."+std::to_string(APP_VER_MINOR)+"."+std::to_string(static_cast<long long>(APP_VER_PATCH)+offset);};
        const std::string targetVersion=fixtureVersion(1),successorVersion=fixtureVersion(2);
        const json args={{"url",ymcc::update_download::packageUrl(targetVersion)},{"sha256",sha},{"version",targetVersion},{"operationId","fixture"}};
        auto seed = [&](size_t bytes, json metadata) { writeText(dataRoot/"update/package.zip.part",payload.substr(0,bytes)); writeText(dataRoot/"update/package.zip.part.json",metadata.dump()); };
        // Exercise the real new version fence before any transport/cache IO.
        reset("version-admission",{full(payload)});
        for(const std::string badVersion : {std::string(APP_VER_STR),std::string("0.0.34"),std::string("01.0.36")}){
            auto rejectedArgs=args;rejectedArgs["version"]=badVersion;bool rejected=false;
            try{fixtureDownloadUpdate(rejectedArgs);}catch(const std::exception&){rejected=true;}
            check(rejected&&requestCount==0,"actual version admission rejects same/old/malformed versions without authority or network");
        }
        const json metadata={{"url",args["url"]},{"sha256",sha},{"version",targetVersion},{"etag","\"A\""},{"totalBytes",payload.size()}};
        for(const std::string mode:{"locked","interrupted","shared-read","both-match"}){
            const bool interrupt=mode=="interrupted"||mode=="both-match";
            auto body=full(payload);
            if(interrupt){body.failAfter=9;body.cancelAtFailure=true;}
            reset("locked-side-"+mode,{body});
            auto prior=metadata;if(mode!="both-match")prior["version"]=APP_VER_STR;
            seed(4,prior);
            const auto side=dataRoot/"update/package.zip.part.json";
            const auto reserve=dataRoot/"update/package.zip.recovery.part";
            const auto lock=CreateFileW(side.c_str(),GENERIC_READ,mode=="shared-read"?FILE_SHARE_READ:0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
            check(lock!=INVALID_HANDLE_VALUE,"exclusive legacy sidecar lock");
            rememberOfficialUpdateOffer({{"version",targetVersion},{"sha256",sha},{"packageBytes",payload.size()}});
            failInitialProbes=2;
            bool failed=false;
            try{fixtureDownloadUpdate(args);}catch(...){failed=true;}
            CloseHandle(lock);
            failInitialProbes=0;
            check(requestCount==1&&requestHeaders[0].find(L"Range:")==std::wstring::npos&&failed==interrupt,
                  ("fresh official target must bypass locked stale annotations without appending old bytes: "+mode).c_str());
            if(interrupt){
                check(readText(reserve)==payload.substr(0,9),"recovery lane must preserve its interrupted transfer");
                g_poolCancel=false;
                scenarios.push_back(partial(9,payload));
                fixtureDownloadUpdate(args);
                check(requestCount==2&&requestHeaders[1].find(L"Range: bytes=9-")!=std::wstring::npos,
                      "after old lock release, resume only the matching recovery transfer");
            }
            check(readText(side)==prior.dump()&&readText(dataRoot/"update/package.zip.part")==payload.substr(0,4)&&
                  readText(dataRoot/"update/package.zip")==payload&&!fspath::exists(reserve),
                  "recovery lane finalized only the verified target and did not touch the old pair");
        }
        reset("offline-orphan-recovery",{});
        writeText(dataRoot/"update/package.zip.recovery.part",payload);
        auto recoveryOnly=args;recoveryOnly["cacheOnly"]=true;
        fixtureDownloadUpdate(recoveryOnly);
        check(requestCount==0&&readText(dataRoot/"update/package.zip")==payload,"complete recovery bytes are usable offline without metadata");
        reset("wrong-offer-side-lock",{});
        seed(4,metadata);
        rememberOfficialUpdateOffer({{"version",targetVersion},{"sha256",std::string(64,'a')}});
        const auto mismatchLock=CreateFileW((dataRoot/"update/package.zip.part.json").c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
        check(mismatchLock!=INVALID_HANDLE_VALUE,"wrong offer lock setup");
        bool refusedLock=false;
        try{fixtureDownloadUpdate(args);}catch(...){refusedLock=true;}
        CloseHandle(mismatchLock);
        check(refusedLock&&requestCount==0&&!fspath::exists(dataRoot/"update/package.zip.recovery.part.json"),
              "an unrelated official offer cannot take the recovery lane");
        reset("bad-recovery-with-valid-length",{});
        auto corrupted=payload;corrupted[0]^=1;
        writeText(dataRoot/"update/package.zip.recovery.part",corrupted);
        bool rejectedRecovery=false;
        try{fixtureDownloadUpdate(recoveryOnly);}catch(...){rejectedRecovery=true;}
        check(rejectedRecovery&&requestCount==0&&!fspath::exists(dataRoot/"update/package.zip")&&
              readText(dataRoot/"update/package.zip.recovery.part")==corrupted,
              "correct length is not a hash proof for a recovery partial");
        reset("both-metadata-files-held",{});
        seed(4,metadata);
        const auto heldReserve=dataRoot/"update/package.zip.recovery.part";
        const auto heldReserveMeta=dataRoot/"update/package.zip.recovery.part.json";
        writeText(heldReserve,"prior");writeText(heldReserveMeta,"{}");
        const auto busyPrimary=CreateFileW((dataRoot/"update/package.zip.part.json").c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
        const auto busyReserve=CreateFileW(heldReserveMeta.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
        check(busyPrimary!=INVALID_HANDLE_VALUE && busyReserve!=INVALID_HANDLE_VALUE,"both metadata locks acquired");
        rememberOfficialUpdateOffer({{"version",targetVersion},{"sha256",sha}});
        bool bothBlocked=false;
        failInitialProbes=2;
        try{fixtureDownloadUpdate(args);}catch(...){bothBlocked=true;}
        CloseHandle(busyReserve);CloseHandle(busyPrimary);
        const int probesLeft=failInitialProbes.exchange(0);
        check(bothBlocked&&requestCount==0&&probesLeft==2&&readText(heldReserve)=="prior"&&
              readText(heldReserveMeta)=="{}"&&readText(dataRoot/"update/package.zip.part")==payload.substr(0,4),
              "when both pairs are locked, stop before network and leave both intact");
        reset("old-file-in-update-directory",{full(payload)});fspath::remove(dataRoot/"update");writeText(dataRoot/"update","old-file-in-directory-slot");
        fixtureDownloadUpdate(args);check(requestCount==1&&readText(dataRoot/"update/package.zip")==payload,"old file in cache directory slot blocked new download");
        reset("completed-cache-offline",{}); writeText(dataRoot/"update/package.zip",payload); fixtureDownloadUpdate(args);
        check(requestCount==0 && progressEvents.back()["phase"]=="downloaded","completed SHA-bound cache reused without HTTP");
        reset("complete-part-offline",{}); seed(payload.size(),metadata); fixtureDownloadUpdate(args);
        check(requestCount==0 && readText(dataRoot/"update/package.zip")==payload,"complete partial finalized offline");
        reset("complete-part-without-total",{}); auto unknown=metadata; unknown.erase("totalBytes"); seed(payload.size(),unknown); fixtureDownloadUpdate(args);
        check(requestCount==0 && readText(dataRoot/"update/package.zip")==payload,"legacy complete partial without saved headers finalized offline");
        for (const auto& kind : std::vector<std::string>{"missing","damaged","wrong-target","wrong-size","locked"}) {
            reset("offline-complete-part-"+kind,{full(payload)});
            const auto side=dataRoot/"update/package.zip.part.json";
            writeText(dataRoot/"update/package.zip.part",payload);
            if(kind=="damaged") writeText(side,"{broken");
            if(kind=="wrong-target") { auto old=metadata; old["version"]=successorVersion; seed(payload.size(),old); }
            if(kind=="wrong-size") { auto old=metadata; old["totalBytes"]=payload.size()+1; seed(payload.size(),old); }
            HANDLE lock=INVALID_HANDLE_VALUE;
            if(kind=="locked"){
                seed(payload.size(),metadata);
                lock=CreateFileW(side.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
                check(lock!=INVALID_HANDLE_VALUE,"failed to lock obsolete resume metadata");
            }
            try { fixtureDownloadUpdate(args); } catch (...) { if(lock!=INVALID_HANDLE_VALUE)CloseHandle(lock); throw; }
            if(lock!=INVALID_HANDLE_VALUE) CloseHandle(lock);
            check(requestCount==0 && readText(dataRoot/"update/package.zip")==payload &&
                progressEvents.back()["phase"]=="downloaded" && !fspath::exists(dataRoot/"update/package.zip.part"),
                "verified partial must finalize before reading obsolete resume metadata");
        }
        reset("locked-complete-part",{});seed(payload.size(),metadata);
        const auto lockedPart=dataRoot/"update/package.zip.part";
        HANDLE partLock=CreateFileW(lockedPart.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
        check(partLock!=INVALID_HANDLE_VALUE,"could not hold a test lock on the partial");
        bool unreadable=false;
        try{fixtureDownloadUpdate(args);}catch(const std::exception& error){unreadable=std::string(error.what())=="Cannot hash the cached partial package";}
        CloseHandle(partLock);
        check(unreadable&&requestCount==0&&readText(lockedPart)==payload,"read failure cannot invalidate the partial");
        fixtureDownloadUpdate(args);
        check(requestCount==0&&readText(dataRoot/"update/package.zip")==payload,"unlocked complete partial did not recover offline");
        auto broken=full(payload); broken.failAfter=4; broken.cancelAtFailure=true;
        // Old resume annotations cannot veto a fresh hash-bound package. This
        // uses the actual handler, transport, file operations and SHA consumer.
        for(const auto& kind:std::vector<std::string>{"future","invalid","wrong-types","duplicate","directory","readonly"}){
            reset("obsolete-cache-"+kind,{full(payload)});seed(4,metadata);
            const auto side=dataRoot/"update/package.zip.part.json";
            if(kind=="directory"){fspath::remove(side);fspath::create_directory(side);writeText(side/"owned-marker.txt","keep isolated old contents");}
            else if(kind=="invalid")writeText(side,"{broken");
            else if(kind=="duplicate")writeText(side,"{\"version\":\"foreign\","+metadata.dump().substr(1));
            else {auto obsolete=metadata;obsolete["schemaVersion"]=99;if(kind=="wrong-types")obsolete["etag"]=17;writeText(side,obsolete.dump());
                if(kind=="readonly")check(SetFileAttributesW(side.c_str(),FILE_ATTRIBUTE_READONLY)!=FALSE,"readonly cache fixture setup");}
            fixtureDownloadUpdate(args);
            check(requestCount==1&&requestHeaders[0].find(L"Range:")==std::wstring::npos&&readText(dataRoot/"update/package.zip")==payload,"obsolete resume metadata blocked download or appended wrong bytes");
        }
        reset("readonly-old-complete",{full(payload)});writeText(dataRoot/"update/package.zip","old-wrong-package");
        check(SetFileAttributesW((dataRoot/"update/package.zip").c_str(),FILE_ATTRIBUTE_READONLY)!=FALSE,"readonly old package setup");
        fixtureDownloadUpdate(args);check(requestCount==1&&readText(dataRoot/"update/package.zip")==payload,"readonly obsolete package blocked replacement");
        reset("directory-in-complete-slot",{full(payload)});writeText(dataRoot/"update/package.zip/marker.txt","do not recurse");
        fixtureDownloadUpdate(args);check(readText(dataRoot/"update/package.zip")==payload,"old directory in package slot blocked update");
        reset("verified-cache-with-locked-annotations",{});seed(payload.size(),metadata);
        const auto lockedSide=dataRoot/"update/package.zip.part.json";
        HANDLE obsoleteLock=CreateFileW(lockedSide.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
        check(obsoleteLock!=INVALID_HANDLE_VALUE,"locked optional metadata fixture setup");
        auto offline=args;offline["cacheOnly"]=true;bool accepted=false;
        try{fixtureDownloadUpdate(offline);accepted=true;}catch(...){CloseHandle(obsoleteLock);throw;}
        CloseHandle(obsoleteLock);
        check(accepted&&requestCount==0&&readText(dataRoot/"update/package.zip")==payload&&progressEvents.back()["phase"]=="downloaded","optional locked metadata overrode proven completed cache");
        reset("cross-restart",{broken}); bool cancelled=false;
        try {fixtureDownloadUpdate(args);} catch(const std::exception&){cancelled=true;}
        check(cancelled && readText(dataRoot/"update/package.zip.part")==payload.substr(0,4),"interruption retains exactly the written prefix");
        const auto saved=json::parse(readText(dataRoot/"update/package.zip.part.json"));
        check(saved["etag"]=="\"A\"" && saved["totalBytes"]==payload.size(),"response identity persisted before interrupted first body");
        scenarios={partial(4,payload)}; requestCount=0; cursor=0; requestHeaders.clear(); g_poolCancel=false; fixtureDownloadUpdate(args);
        check(requestCount==1 && requestHeaders[0].find(L"Range: bytes=4-")!=std::wstring::npos,"restart requests actual preserved byte offset");
        check(requestHeaders[0].find(L"If-Range: \"A\"")!=std::wstring::npos && readText(dataRoot/"update/package.zip")==payload,"restart uses stored strong validator and final real SHA-256");
        reset("range-ignored",{full(payload),full(payload)}); seed(4,metadata); fixtureDownloadUpdate(args);
        check(requestCount==2 && requestHeaders[1].find(L"Range:")==std::wstring::npos && readText(dataRoot/"update/package.zip")==payload,"200 resume response restarts without mixing prefix");
        reset("etag-changed",{partial(4,payload,"\"B\""),full(payload,"\"B\"")}); seed(4,metadata); fixtureDownloadUpdate(args);
        check(requestCount==2 && readText(dataRoot/"update/package.zip")==payload,"changed resumed ETag restarts cleanly");
        reset("weak-etag",{partial(4,payload,"W/\"A\"")}); auto weak=metadata;weak["etag"]="W/\"A\"";seed(4,weak);fixtureDownloadUpdate(args);
        check(requestHeaders[0].find(L"If-Range:")==std::wstring::npos,"weak ETag not emitted into request");
        auto shortRange=partial(4,payload);shortRange.body=payload.substr(4,3);shortRange.headers[WINHTTP_QUERY_CONTENT_LENGTH]="3";
        shortRange.headers[WINHTTP_QUERY_CONTENT_RANGE]="bytes 4-6/"+std::to_string(payload.size());
        reset("bounded-segments",{shortRange,partial(7,payload)});seed(4,metadata);fixtureDownloadUpdate(args);
        check(requestCount==2 && requestHeaders[1].find(L"Range: bytes=7-")!=std::wstring::npos && readText(dataRoot/"update/package.zip")==payload,"server-bounded segments advance the preserved offset");
        reset("metadata-write-failure",{partial(4,payload)}); seed(4,metadata); failMetadataWrite=2;bool failed=false;
        try{fixtureDownloadUpdate(args);}catch(const std::exception&){failed=true;}
        check(failed && cursor==0 && readText(dataRoot/"update/package.zip.part")==payload.substr(0,4),"metadata failure stops before appending any bytes");
        reset("wrong-identity",{full(payload)});auto stale=metadata;stale["sha256"]=std::string(64,'0');seed(4,stale);fixtureDownloadUpdate(args);
        check(requestHeaders[0].find(L"Range:")==std::wstring::npos,"partial from a different expected SHA not reused");
        reset("malformed-metadata",{full(payload)});auto malformed=metadata;malformed["totalBytes"]=-1;seed(4,malformed);fixtureDownloadUpdate(args);
        check(requestHeaders[0].find(L"Range:")==std::wstring::npos,"negative metadata length resets before download");
        reset("checksum-restart",{full(std::string(payload.size(),'X')),full(payload)});fixtureDownloadUpdate(args);
        check(requestCount==2 && readText(dataRoot/"update/package.zip")==payload,"wrong complete SHA never becomes install input");
        reset("bad-completed-cache",{full(payload)});writeText(dataRoot/"update/package.zip","STALE CACHE");fixtureDownloadUpdate(args);
        check(requestCount==1 && readText(dataRoot/"update/package.zip")==payload,"wrong completed cache hash forces a fresh request");
        reset("large-header-real-transport",{full(payload)}); scenarios[0].headers[WINHTTP_QUERY_CONTENT_LENGTH]="5000000000";
        const auto large=downloadFileAttempt(args["url"].get<std::string>(),(dataRoot/"update/package.zip.part").wstring(),{},0,0,{},true);
        check(!large.ok && large.expectedBytes==5000000000ULL && readText(dataRoot/"update/package.zip.part")==payload,"real extracted WinHTTP path retains 64-bit total without allocating it");
        reset("initial-metadata-failure",{}); failMetadataWrite=1;failed=false;
        try{fixtureDownloadUpdate(args);}catch(const std::exception&){failed=true;}
        check(failed && requestCount==0 && progressEvents.back()["phase"]=="failed" && progressEvents.back()["version"]==targetVersion,"initial cache preflight failure publishes the current failed operation");
        reset("url-binding",{full(payload)});auto wrongUrl=metadata;wrongUrl["url"]="https://other.invalid/YeManCC.zip";seed(4,wrongUrl);fixtureDownloadUpdate(args);
        check(requestHeaders[0].find(L"Range:")==std::wstring::npos,"different original URL cannot reuse a partial file");
        reset("version-binding",{full(payload)});auto wrongVersion=metadata;wrongVersion["version"]=successorVersion;seed(4,wrongVersion);fixtureDownloadUpdate(args);
        check(requestHeaders[0].find(L"Range:")==std::wstring::npos,"different version cannot reuse a partial file");
        reset("oversized-metadata",{full(payload)});writeText(dataRoot/"update/package.zip.part",payload.substr(0,4));writeText(dataRoot/"update/package.zip.part.json",std::string(65537,'x'));fixtureDownloadUpdate(args);
        check(requestHeaders[0].find(L"Range:")==std::wstring::npos,"oversized metadata discarded without unbounded JSON read");
        reset("typed-metadata",{full(payload)});auto wrongType=metadata;wrongType["etag"]=1;seed(4,wrongType);fixtureDownloadUpdate(args);
        check(requestHeaders[0].find(L"Range:")==std::wstring::npos,"wrong metadata optional type resets safely");
        reset("local-offset-mismatch",{});writeText(dataRoot/"update/package.zip.part",payload.substr(0,4));
        const auto wrongOffset=downloadFileAttempt(args["url"].get<std::string>(),(dataRoot/"update/package.zip.part").wstring(),{},0,5,"\"A\"",true);
        check(!wrongOffset.ok && wrongOffset.restartRequired && requestCount==0 && readText(dataRoot/"update/package.zip.part")==payload.substr(0,4),"changed local file size rejected before any request or append");
        Scenario unavailable;unavailable.status=503;unavailable.headers[WINHTTP_QUERY_ETAG]="\"WRONG-ERROR-PAGE\"";
        reset("error-page-validator",{unavailable,partial(4,payload)});seed(4,metadata);fixtureDownloadUpdate(args);
        check(requestHeaders[1].find(L"If-Range: \"A\"")!=std::wstring::npos,"HTTP error headers cannot replace the accepted partial-file validator");
        reset("date-not-proven-strong",{partial(4,payload)});auto dated=metadata;dated.erase("etag");dated["lastModified"]="Mon, 01 Jan 2024 00:00:00 GMT";seed(4,dated);fixtureDownloadUpdate(args);
        check(requestHeaders[0].find(L"If-Range:")==std::wstring::npos && readText(dataRoot/"update/package.zip")==payload,"unproven modification date not emitted as If-Range; full SHA stays mandatory");
        reset("encoded-rejected-before-append",{partial(4,payload)});scenarios[0].headers[WINHTTP_QUERY_CONTENT_ENCODING]="gzip";seed(4,metadata);
        const auto encoded=downloadFileAttempt(args["url"].get<std::string>(),(dataRoot/"update/package.zip.part").wstring(),{},0,4,"\"A\"",true);
        check(!encoded.ok && encoded.restartRequired && cursor==0 && readText(dataRoot/"update/package.zip.part")==payload.substr(0,4),"encoded body never appended to the approved prefix");
        reset("matching-416-sha-still-required",{});Scenario complete;complete.status=416;complete.headers[WINHTTP_QUERY_CONTENT_RANGE]="bytes */"+std::to_string(payload.size());scenarios={complete};seed(payload.size(),metadata);
        const auto completeResult=downloadFileAttempt(args["url"].get<std::string>(),(dataRoot/"update/package.zip.part").wstring(),{},0,payload.size(),"\"A\"",true);
        check(completeResult.ok && completeResult.receivedBytes==payload.size() && sha256File((dataRoot/"update/package.zip.part").wstring())==sha,"matching 416 does not bypass file SHA identity proof");
        reset("rejected-response-no-append",{partial(4,payload,"\"B\"")});seed(4,metadata);
        const auto direct=downloadFileAttempt(args["url"].get<std::string>(),(dataRoot/"update/package.zip.part").wstring(),{},0,4,"\"A\"",true);
        check(!direct.ok && direct.restartRequired && cursor==0 && readText(dataRoot/"update/package.zip.part")==payload.substr(0,4),"rejected resumed entity does not mutate prior file");
        const json backgroundArgs = [&]{auto value=args;value["background"]=true;return value;}();
        reset("background-round-bounded",{unavailable,unavailable,unavailable});seed(4,metadata);bool exhausted=false;
        try{fixtureDownloadUpdate(backgroundArgs);}catch(const std::exception& error){exhausted=std::string(error.what()).find("round exhausted")!=std::string::npos;}
        check(exhausted && requestCount==3 && readText(dataRoot/"update/package.zip.part")==payload.substr(0,4),"background stops after three attempts and retains Range prefix");
        check(g_updateDownloadControl.status().operation.empty(),"failed round releases live native ownership");
        reset("cache-only-missing",{});auto cacheArgs=backgroundArgs;cacheArgs["cacheOnly"]=true;bool missing=false;
        try{fixtureDownloadUpdate(cacheArgs);}catch(const std::exception&){missing=true;}
        check(missing && requestCount==0,"startup cache validation cannot fall through to HTTP");
        check(progressEvents.back()["phase"]=="interrupted"&&progressEvents.back()["error"]=="",
              "cache miss is not a failed network download");
        reset("cache-only-valid",{});writeText(dataRoot/"update/package.zip",payload);fixtureDownloadUpdate(cacheArgs);
        check(requestCount==0 && progressEvents.back()["phase"]=="downloaded","offline ready receipt requires real cached SHA proof");
        reset("cache-only-corrupt",{});writeText(dataRoot/"update/package.zip","CORRUPT");bool corrupt=false;
        try{fixtureDownloadUpdate(cacheArgs);}catch(const std::exception&){corrupt=true;}
        check(corrupt && requestCount==0,"corrupt cached archive is never marked ready or downloaded during cache-only probe");
        reset("cache-only-complete-part",{});seed(payload.size(),metadata);fixtureDownloadUpdate(cacheArgs);
        check(requestCount==0 && readText(dataRoot/"update/package.zip")==payload,"cache-only probe heals final-byte crash without HTTP");
        reset("game-before-background",{});seed(4,metadata);g_updateGameDetected=true;bool gameBlocked=false;
        try{fixtureDownloadUpdate(backgroundArgs);}catch(const std::exception&){gameBlocked=true;}
        check(gameBlocked && requestCount==0 && readText(dataRoot/"update/package.zip.part")==payload.substr(0,4),"detected game refuses background work before hashing network or cache cleanup");
        reset("stale-game-observation",{});fixtureTick+=15001;bool staleBlocked=false;
        try{fixtureDownloadUpdate(backgroundArgs);}catch(const std::exception&){staleBlocked=true;}
        check(staleBlocked&&requestCount==0,"stale game observation fails closed before any background IO");
        reset("unknown-game-state",{});setUpdateBackgroundIdle(nullptr);bool unknownBlocked=false;
        try{fixtureDownloadUpdate(backgroundArgs);}catch(const std::exception&){unknownBlocked=true;}
        check(unknownBlocked&&requestCount==0,"unknown or unacknowledged game activity fails closed");
        reset("game-during-body",{});seed(4,metadata);auto gameResponse=partial(4,payload);gameResponse.gameAfterFirstRead=true;scenarios={gameResponse};bool bodyPaused=false;
        try{fixtureDownloadUpdate(backgroundArgs);}catch(const std::exception&){bodyPaused=true;}
        check(bodyPaused && readText(dataRoot/"update/package.zip.part")==payload.substr(0,4),"game appearing during read prevents append and preserves prior Range prefix");
        g_updateGameDetected=false;scenarios={partial(4,payload)};requestCount=0;cursor=0;fixtureDownloadUpdate(backgroundArgs);
        check(requestHeaders.back().find(L"Range: bytes=4-")!=std::wstring::npos&&readText(dataRoot/"update/package.zip")==payload,"game exit resumes the retained valid prefix");
        check(sha256FileCancellable((dataRoot/"update/package.zip").wstring(),[]{return true;}).empty(),"background SHA hashing has a cancellation boundary between file reads");
        for(const bool manualExit:{false,true}){
        reset(manualExit?"manual-exit-while-headers-pending":"game-while-headers-pending",{});auto stalledHeaders=full(payload);stalledHeaders.stallHeaders=true;scenarios={stalledHeaders};
        fixtureHeadersEvent=CreateEventW(nullptr,TRUE,FALSE,nullptr);check(fixtureHeadersEvent!=nullptr,"fixture creates own header wait event");
        bool signalled=false,headerPaused=false;std::thread pauseHeaders([&]{signalled=WaitForSingleObject(fixtureHeadersEvent,1500)==WAIT_OBJECT_0;if(signalled){if(manualExit)g_poolCancel=true;else g_updateGameDetected=true;}});
        try{fixtureDownloadUpdate(manualExit?args:backgroundArgs);}catch(const std::exception& error){headerPaused=std::string(error.what()).find(manualExit?"cancelled":"paused")!=std::string::npos;}
        pauseHeaders.join();CloseHandle(fixtureHeadersEvent);fixtureHeadersEvent=nullptr;
        check(signalled&&headerPaused&&requestCount==1,"pending native headers stop on game admission without receiving server headers");
        check(!fspath::exists(dataRoot/"update/package.zip")&&g_updateDownloadControl.status().operation.empty(),"cancelled header wait releases original owner without a ready cache");
        check(fixtureClosedHandles==3&&fixtureCallbackContext==0,"header cancellation closes each adopted native handle and retires callback context once");
        }
        for(const bool failRegistration:{true,false}){
            reset(failRegistration?"async-callback-registration-failure":"async-context-failure",{});auto response=full(payload);
            response.failCallbackRegistration=failRegistration;response.failCallbackContext=!failRegistration;scenarios={response};
            const auto failed=downloadFileAttempt(args["url"],(dataRoot/"update/package.zip.part").wstring(),{},0,0,{},true,{},0,[]{return false;});
            check(!failed.ok&&fixtureClosedHandles==3&&fixtureCallbackContext==0,"failed async construction releases all three handles and leaves no callback owner");
        }
        reset("manual-during-game",{full(payload)});g_updateGameDetected=true;setUpdateBackgroundIdle(nullptr);fixtureDownloadUpdate(args);
        check(requestCount==1&&readText(dataRoot/"update/package.zip")==payload,"explicit user update retains its own admission separate from background pause");
        reset("idle-admission-after-merged-ready",{full(payload)});fixtureRegisterPredownload();
        {
            const auto& activity=policyHandlers.at("app.updatePredownloadActivity");
            const auto retired=fixtureIdleActivity();
            check(activity(retired)==true,"scope-bound idle is accepted before suspend");
            fixtureCoalescedReady();
            bool refused=false;
            try{fixtureDownloadUpdate(backgroundArgs);}catch(const std::exception& e){refused=std::string(e.what())=="Background update paused for game activity";}
            check(refused&&requestCount==0,"current background handler cannot use pre-sleep idle even when its own request stamp is current");
            check(activity(fixtureIdleActivity())==true&&activity(retired)==false,"late pre-sleep activity cannot overwrite the current idle receipt");
            fixtureDownloadUpdate(backgroundArgs);
            check(requestCount==1&&readText(dataRoot/"update/package.zip")==payload,"same background path resumes after current idle is confirmed");
        }
        reset("policy-roundtrip",{});fixtureRegisterPredownload();
        const auto readPolicy=[&](){return bindUpdatePredownloadPolicyRead(fixturePolicyWrite(json::object()))(json::object());};
        check(readPolicy()["enabled"]==true && readPolicy()["bootId"]=="fixture-boot-A","policy defaults on with explicit OS boot identity");
        fixturePolicyWriteHandler("app.updatePredownloadSet")(fixturePolicyWrite({{"enabled",false}}));
        check(readPolicy()["enabled"]==false,"disabled preference persists with actual atomic file readback");
        fixturePolicyWriteHandler("app.updatePredownloadSchedule")(fixturePolicyWrite({{"failureCount",2},{"nextCheckAt",0}}));
        check(readPolicy()["enabled"]==false && readPolicy()["failureCount"]==2,"schedule write preserves user preference");
        auto notifyArgs=args;notifyArgs["bootId"]="fixture-boot-A";
        check(fixturePolicyWriteHandler("app.updatePredownloadNotified")(fixturePolicyWrite(notifyArgs))==false,"notice cannot be acknowledged without a verified ready package receipt");
        updateProgressPost({{"phase","downloaded"},{"version",args["version"]},{"sha256",args["sha256"]}});
        check(fixturePolicyWriteHandler("app.updatePredownloadNotified")(fixturePolicyWrite(notifyArgs))==true && readPolicy()["lastNotifiedBoot"]=="fixture-boot-A","accepted notice boot receipt persists alongside disabled preference");
        notifyArgs["bootId"]="another-boot";
        check(fixturePolicyWriteHandler("app.updatePredownloadNotified")(fixturePolicyWrite(notifyArgs))==false,"late receipt for another boot cannot overwrite deduplication");
        fixturePolicyWriteHandler("app.updatePredownloadTarget")(fixtureTarget(args));
        check(readPolicy()["targetVersion"]==args["version"] && readPolicy()["nextCheckAt"]==0 && readPolicy()["lastNotifiedBoot"]=="fixture-boot-A","successor identity is durable before cancellation and preserves boot receipt");
        bool disabledBlocked=false;try{fixtureDownloadUpdate(backgroundArgs);}catch(const std::exception&){disabledBlocked=true;}
        check(disabledBlocked&&requestCount==0,"persisted disabled policy rejects late queued background work");
        auto pause = fixtureIdleActivity();
        pause["idle"] = false;
        policyHandlers.at("app.updatePredownloadActivity")(pause);
        check(!updateBackgroundAdmitted(fixturePower),"game activity gate revokes native background admission");
        {
            const auto& activity=policyHandlers.at("app.updatePredownloadActivity");
            const auto staleIdle=fixtureIdleActivity();
            check(activity(staleIdle)==true&&updateBackgroundAdmitted(fixturePower),"current idle authorizes the original background scope");
            ++fixturePower.suspendSerial;++fixturePower.publicationRevision;
            check(!updateBackgroundAdmitted(fixturePower),"coalesced next Ready does not inherit the previous idle permit");
            check(activity(staleIdle)==false&&!updateBackgroundAdmitted(fixturePower),"late old-scope idle IPC cannot authorize the new Ready");
            auto preNoticeIdle=fixtureIdleActivity();++fixturePower.observedNotificationSequence;
            check(activity(preNoticeIdle)==false&&!updateBackgroundAdmitted(fixturePower),"older notification idle IPC cannot establish admission");
            check(activity(fixtureIdleActivity())==true&&updateBackgroundAdmitted(fixturePower),"current idle receipt recovers background admission");
        }
        auto before=readText(updatePredownloadPolicyPath());failMetadataWrite=metadataWrites+1;bool saveFailed=false;
        try{fixturePolicyWriteHandler("app.updatePredownloadSet")(fixturePolicyWrite({{"enabled",true}}));}catch(const std::exception&){saveFailed=true;}
        check(saveFailed && readText(updatePredownloadPolicyPath())==before,"atomic persistence failure cannot report a fictitious enabled state");failMetadataWrite=0;
        writeText(updatePredownloadPolicyPath(),"{broken JSON");check(readPolicy()["enabled"]==true&&readPolicy().contains("configReadError"),"malformed disposable policy blocks default background preparation");
        writeText(updatePredownloadPolicyPath(),"");check(readPolicy()["enabled"]==true&&readPolicy().contains("configReadError"),"empty old policy blocks default background preparation");
        writeText(updatePredownloadPolicyPath(),std::string(65537,'x'));check(readPolicy()["enabled"]==true&&readPolicy().contains("configReadError"),"oversized disposable policy blocks bounded default recovery");
        fixturePolicyWriteHandler("app.updatePredownloadSet")(fixturePolicyWrite({{"enabled",false}}));check(readPolicy()["enabled"]==false,"recovered policy can be saved and read back normally");
        Control control;
        { Control::Lease lease(control,"background-owner",true);
          check(!control.cancel("stale-owner") && !control.cancelled("background-owner"),"stale operation cancellation cannot affect a newer owner");
          check(control.cancel("background-owner") && control.cancelled("background-owner"),"matching background owner can be cancelled"); }
        check(control.status().operation.empty(),"RAII clears operation and cancellation state");
        { Control::Lease lease(control,"manual-owner",false);check(!control.cancel("manual-owner"),"background off cannot cancel explicit manual update"); }
        // Real filesystem cache maintenance; every path is below this run's
        // fresh fixture directory. No installed application state is touched.
        check(control.retire("queued-owner"),"queued background owner can be fenced before it starts");
        bool retiredStart=false;try {Control::Lease lease(control,"queued-owner",true);}catch(const std::exception&){retiredStart=true;}
        check(retiredStart && control.status().operation.empty(),"retired queued background POST never acquires ownership");
        {Control::Lease lease(control,"manual-owner",false);check(!control.retire("manual-owner")&&!control.cancelled("manual-owner"),"retire cannot stop explicit manual download");
         check(control.retire("unrelated-owner")&&control.status().operation=="manual-owner","fencing unrelated queued work preserves active manual owner");}
        {Control::Lease lease(control,"active-background",true);check(control.retire("active-background")&&control.cancelled("active-background"),"retirement requests stop without clearing live lease");check(control.status().operation=="active-background","retired live owner retains ownership until RAII exit");}
        reset("cache-clear",{});fixtureTransaction=json::object();
        auto cacheRoot=dataRoot/"update";fspath::create_directories(cacheRoot/"staging");fspath::create_directories(cacheRoot/"rollback");
        writeText(cacheRoot/"staging/keep","staging");writeText(cacheRoot/"rollback/keep","rollback");writeText(cacheRoot/"transaction.json","transaction");
        fixturePolicyWriteHandler("app.updatePredownloadSet")(fixturePolicyWrite({{"enabled",false}}));
        fixturePolicyWriteHandler("app.updatePredownloadTarget")(fixtureTarget(args));
        writeText(cacheRoot/"package.zip","123456");writeText(cacheRoot/"package.zip.part","1234");writeText(cacheRoot/"package.zip.part.json","12");
        const auto unstamped=fixtureClearCache({{"operationId","maintenance-owner"}});
        check(unstamped["powerInterrupted"]==true&&unstamped["bytesFreed"]==0&&fspath::exists(cacheRoot/"package.zip"),"unbound cache clear cannot delete");
        const auto staleClear=fixturePolicyWrite({{"operationId","maintenance-owner"}});
        const auto priorPolicy=readPolicy(); const auto priorProgress=progressEvents.size();
        fixtureCoalescedReady();
        const auto expiredClear=fixtureClearCache(staleClear);
        check(expiredClear["powerInterrupted"]==true&&expiredClear["bytesFreed"]==0&&fspath::exists(cacheRoot/"package.zip")&&readPolicy()==priorPolicy&&progressEvents.size()==priorProgress,"Ready-to-Ready old clear cannot delete or publish policy/progress");
        auto interruptedCache=dataRoot/"partial-power-cache";
        writeText(interruptedCache/"package.zip","123");writeText(interruptedCache/"package.zip.part","456");writeText(interruptedCache/"package.zip.part.json","789");
        const PowerPolicyWriteScope partialPermit(fixturePolicyWrite(json::object()));
        const auto partial=ymcc::update_download::clearPackageCache(interruptedCache,[&]{
            if(!fspath::exists(interruptedCache/"package.zip"))fixtureCoalescedReady();
            return partialPermit.publicationCurrent();
        });
        check(partial.interrupted&&partial.bytes==3&&!fspath::exists(interruptedCache/"package.zip")&&fspath::exists(interruptedCache/"package.zip.part")&&fspath::exists(interruptedCache/"package.zip.part.json"),"partial expiry keeps exact byte receipt and does not delete successor leaves");
        const auto clearArgs=fixturePolicyWrite({{"operationId","maintenance-owner"}});
        {std::unique_lock<std::mutex> lease(g_updateOperationMtx);const auto busy=fixtureClearCache(clearArgs);
         check(busy["busy"]==true&&busy["ok"]==false&&fspath::exists(cacheRoot/"package.zip"),"cache clear try-lock never waits or deletes under active download/install");}
        fixtureTransaction={{"stage","install"},{"phase","interrupted"}};
        check(fixtureClearCache(clearArgs)["busy"]==true&&fspath::exists(cacheRoot/"package.zip"),"incomplete installation preserves recovery package");fixtureTransaction=json::object();
        const auto cleared=fixtureClearCache(clearArgs);
        check(cleared["ok"]==true&&cleared["bytesFreed"]==12,"actual cache clear deletes only complete/partial/sidecar and counts removed bytes");
        check(!fspath::exists(cacheRoot/"package.zip")&&!fspath::exists(cacheRoot/"package.zip.part")&&!fspath::exists(cacheRoot/"package.zip.part.json"),"all three cache leaves deleted");
        check(readText(cacheRoot/"staging/keep")=="staging"&&readText(cacheRoot/"rollback/keep")=="rollback"&&readText(cacheRoot/"transaction.json")=="transaction","staging rollback and journal remain unchanged");
        const auto savedClear=readPolicy();
        check(savedClear["enabled"]==false&&!savedClear.contains("targetVersion")&&!savedClear.contains("targetSha256")&&savedClear["nextCheckAt"].get<int64_t>()>static_cast<int64_t>(time(nullptr))*1000+590000,"cleanup preserves enabled preference and starts ten minute quiet window");
        check(fixturePolicyWriteHandler("app.updatePredownloadTarget")(fixtureTarget(args))==false&&!readPolicy().contains("targetVersion"),"late successor hint cannot revive cleared cache within quiet window");
        check(fixtureClearCache(clearArgs)["bytesFreed"]==0,"empty cache clear is idempotent");
        const auto recoveryCache=cacheRoot/"package.zip.recovery.part";
        const auto recoverySide=cacheRoot/"package.zip.recovery.part.json";
        writeText(recoveryCache,"reserve");writeText(recoverySide,"meta");
        const auto heldSide=CreateFileW(recoverySide.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
        check(heldSide!=INVALID_HANDLE_VALUE,"exclusive recovery annotation fixture");
        const auto clearedReserve=fixtureClearCache(clearArgs);
        CloseHandle(heldSide);
        check(clearedReserve["ok"]==false&&clearedReserve["bytesFreed"]==7&&!fspath::exists(recoveryCache)&&readText(recoverySide)=="meta",
              "report the locked recovery annotation while removing only the unlocked partial");
        const auto released=fixtureClearCache(clearArgs);
        check(released["ok"]==true&&released["bytesFreed"]==4&&!fspath::exists(recoverySide)&&
              readText(cacheRoot/"rollback/keep")=="rollback","clear the released recovery annotation without touching rollback");
        fixturePolicyWriteHandler("app.updatePredownloadSet")(fixturePolicyWrite({{"enabled",true}}));
        check(policyHandlers.at("app.updatePredownloadActivity")(fixtureIdleActivity())==true,"fresh idle proof isolates the quiet-policy check after the injected boundary");
        auto unknownQueued=backgroundArgs;unknownQueued["operationId"]="queued-before-renderer-loss";
        bool quietBlocked=false;try{fixtureDownloadUpdate(unknownQueued);}catch(const std::exception& error){quietBlocked=std::string(error.what()).find("paused after cache cleanup")!=std::string::npos;}
        check(quietBlocked&&requestCount==0,"persisted quiet policy rejects unidentified queued background work after renderer loss");
        writeText(cacheRoot/"package.zip",payload);fixtureDownloadUpdate(args);
        check(requestCount==0&&progressEvents.back()["phase"]=="downloaded","manual cache verification is allowed during cleanup quiet period");
        fixtureClearCache(clearArgs);
        writeText(cacheRoot/"package.zip","locked");writeText(cacheRoot/"package.zip.part","remove");
        HANDLE cacheLock=CreateFileW((cacheRoot/"package.zip").c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
        check(cacheLock!=INVALID_HANDLE_VALUE,"fixture holds cache file open without delete sharing");
        const auto locked=fixtureClearCache(clearArgs);CloseHandle(cacheLock);
        check(locked["ok"]==false&&locked["bytesFreed"]==6&&fspath::exists(cacheRoot/"package.zip")&&!fspath::exists(cacheRoot/"package.zip.part"),"partial clear reports locked file honestly and removes unlocked file");
        const json priorSnapshot{{"phase","downloaded"},{"percent",100}};
        fixtureActualProgressPost(priorSnapshot);
        const auto snapshotBytes=readText(updateProgressPath());
        const PowerPolicyWriteScope progressPermit(fixturePolicyWrite(json::object()));
        ioSuspendAtFlush=true;
        fixtureActualProgressPost({{"phase","idle"},{"percent",0}},[&]{return progressPermit.publicationCurrent();});
        check(!ioSuspendAtFlush&&readText(updateProgressPath())==snapshotBytes&&g_updateProgress==priorSnapshot,
              "expiry during real progress atomic flush keeps durable and live successor state unchanged");
        check(policyHandlers.at("app.updatePredownloadActivity")(fixtureIdleActivity())==true,"restore fresh idle proof before unrelated retirement regression");
        SetFileAttributesW((cacheRoot/"package.zip").c_str(),FILE_ATTRIBUTE_READONLY);
        check(!ymcc::update_download::clearPackageCache(cacheRoot).errors.empty()&&fspath::exists(cacheRoot/"package.zip"),"read-only deletion failure cannot be reported as success");
        SetFileAttributesW((cacheRoot/"package.zip").c_str(),FILE_ATTRIBUTE_NORMAL);
        ymcc::update_download::clearPackageCache(cacheRoot);fspath::create_directories(cacheRoot/"package.zip");writeText(cacheRoot/"package.zip/keep","keep");
        check(!ymcc::update_download::clearPackageCache(cacheRoot).errors.empty()&&fspath::exists(cacheRoot/"package.zip/keep"),"cache leaf directory never recursively deleted");
        check(!ymcc::update_download::clearPackageCache(cacheRoot/"transaction.json").errors.empty(),"non-directory cache root rejected");
        check(ymcc::update_download::clearPackageCache(dataRoot/"missing-cache").errors.empty(),"missing cache root is harmless");
        const auto outside=dataRoot/"outside-cache";fspath::create_directories(outside);writeText(outside/"package.zip","outside bytes");
        const auto linkedRoot=dataRoot/"linked-cache";
        check(makeFixtureJunction(linkedRoot,outside),"fixture creates real directory reparse point");
        check(!ymcc::update_download::clearPackageCache(linkedRoot).errors.empty()&&readText(outside/"package.zip")=="outside bytes","linked cache root refuses deletion without following the junction");
        const auto leafCache=dataRoot/"leaf-cache";fspath::create_directories(leafCache);
        check(makeFixtureJunction(leafCache/"package.zip",outside),"fixture creates linked cache leaf");
        check(!ymcc::update_download::clearPackageCache(leafCache).errors.empty()&&readText(outside/"package.zip")=="outside bytes","linked cache leaf is never traversed or recursively removed");
                const auto retiredReply=policyHandlers.at("app.retireUpdateDownload")({{"operationId","late-background"}});
        check(retiredReply["retired"]==true&&retiredReply["active"]==false,"real retirement handler proves queued owner inactive");
        bool blockedQueued=false;auto queuedArgs=backgroundArgs;queuedArgs["operationId"]="late-background";
        fixturePolicyWriteHandler("app.updatePredownloadSet")(fixturePolicyWrite({{"enabled",true}}));
        {auto policy=updatePredownloadPolicyRead();policy["cacheQuietUntil"]=0;updatePredownloadPolicyWrite(policy);}
        try{fixtureDownloadUpdate(queuedArgs);}catch(const std::exception&){blockedQueued=true;}
        check(blockedQueued&&requestCount==0,"real downloader rejects retired queued POST without network or cache writes");
                json report={{"status","PASS"},{"checks",checks+1},{"scope","Extracted production policy/WinHTTP downloader/update handler/SHA-256. All network calls mocked; only unique fixture files touched. No product, installation, remote request or hardware."}};
        writeText(fixtureRoot/"result.json",report.dump(2));
        std::cout<<"UPDATER_RESUME_NATIVE_SELFTEST_OK checks="<<checks<<"\n";
        return 0;
#endif
    } catch(const std::exception& error) {std::cerr<<error.what()<<"\n";return 1;}
}
