// Exercise the production ACL owner and two-object prepare decisions without filesystem I/O.
#include <windows.h>
#include <aclapi.h>
#include <sddl.h>
#include <cstdlib>
#include <iostream>
#include <string_view>
#include "json.hpp"
#ifdef YMCC_FAN_DISK_RECEIPT
#include "../native/log_jsonl_boundary.h"
#include "../native/log_snapshot_state.h"
#include "../native/sleep_fact_log_record.h"
#endif

namespace {
const wchar_t* descriptor = nullptr;
unsigned reads = 0, writes = 0;
int parentObject, directoryObject, tokenObject, pendingObject;
constexpr wchar_t root[] = L"G:\\unused-fan-fixture";
const std::wstring dirPath = std::wstring(root) + L"\\fan-host";
const std::wstring tokPath = dirPath + L"\\YeManFanHost.session";
struct PrepareFixture {
    std::wstring directoryAcl, tokenAcl, cleanAcl;
    bool hasToken = true, directoryRepaired = false, tokenRepaired = false;
    std::string trace;
    const wchar_t* pendingAcl = nullptr;
    bool pendingOpen = false, removed = false, published = false;
    bool flushFails = false, renameFails = false, revokeOnAcl = false, revokeOnFlush = false, revoked = false;
};
PrepareFixture* prep = nullptr;

BOOL WINAPI fakeCreateDirectory(LPCWSTR name, LPSECURITY_ATTRIBUTES security) {
    if (!prep || name != dirPath || !security || !security->lpSecurityDescriptor) std::abort();
    SetLastError(ERROR_ALREADY_EXISTS);
    return FALSE;
}
HANDLE WINAPI fakeOpen(LPCWSTR name, DWORD access, DWORD share, LPSECURITY_ATTRIBUTES security, DWORD disposition, DWORD flags, HANDLE) {
    if (!prep) std::abort();
    if (disposition == CREATE_NEW) {
        if (!prep->pendingAcl || prep->pendingOpen || share || !security || !security->lpSecurityDescriptor ||
            access != (GENERIC_WRITE | READ_CONTROL | DELETE) || flags != FILE_FLAG_WRITE_THROUGH ||
            !std::wstring_view(name).starts_with(tokPath + L".private.")) std::abort();
        prep->trace += 'n';
        prep->pendingOpen = true;
        return &pendingObject;
    }
    if (disposition != OPEN_EXISTING || !(flags & FILE_FLAG_OPEN_REPARSE_POINT) || (share & FILE_SHARE_DELETE)) std::abort();
    if (name == std::wstring_view(root)) return &parentObject;
    if (name == dirPath) return &directoryObject;
    if (name != tokPath) std::abort();
    if (prep->hasToken) return &tokenObject;
    SetLastError(ERROR_FILE_NOT_FOUND);
    return INVALID_HANDLE_VALUE;
}
BOOL WINAPI fakeType(HANDLE h, LPBY_HANDLE_FILE_INFORMATION info) {
    if (!prep || (h != &parentObject && h != &directoryObject && h != &tokenObject && h != &pendingObject)) std::abort();
    info->dwFileAttributes = h == &tokenObject || h == &pendingObject ? FILE_ATTRIBUTE_NORMAL : FILE_ATTRIBUTE_DIRECTORY;
    info->nNumberOfLinks = 1;
    return TRUE;
}
BOOL WINAPI fakeClose(HANDLE h) {
    if (h == &pendingObject) {
        if (!prep || !prep->pendingOpen) std::abort();
        prep->pendingOpen = false;
        prep->trace += 'c';
        return TRUE;
    }
    if (h == &parentObject || h == &directoryObject || h == &tokenObject) return TRUE;
    return CloseHandle(h); // The fixture only reads its own process token.
}

DWORD WINAPI readFixtureDescriptor(HANDLE h, SE_OBJECT_TYPE type, SECURITY_INFORMATION info,
    PSID* owner, PSID*, PACL* dacl, PACL*, PSECURITY_DESCRIPTOR* result) {
    ++reads;
    if (type != SE_FILE_OBJECT || info != (OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION)) return ERROR_INVALID_PARAMETER;
    const wchar_t* sddl = descriptor;
    if (prep && h == &pendingObject) {
        if (!prep->pendingOpen) std::abort();
        prep->trace += 'p';
        prep->revoked = prep->revokeOnAcl;
        sddl = prep->pendingAcl;
    } else if (prep) {
        if (h != &tokenObject && h != &directoryObject) std::abort();
        const bool token = h == &tokenObject;
        prep->trace += token ? 't' : 'd';
        const bool clean = token ? prep->tokenRepaired : prep->directoryRepaired;
        sddl = (clean ? prep->cleanAcl : token ? prep->tokenAcl : prep->directoryAcl).c_str();
    }
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, SDDL_REVISION_1, result, nullptr)) return GetLastError();
    BOOL defaulted = FALSE, present = FALSE;
    if (!GetSecurityDescriptorOwner(*result, owner, &defaulted) ||
        !GetSecurityDescriptorDacl(*result, &present, dacl, &defaulted) || !present) return ERROR_INVALID_DATA;
    return ERROR_SUCCESS;
}

DWORD WINAPI fixtureWrite(HANDLE h, SE_OBJECT_TYPE type, SECURITY_INFORMATION flags, PSID owner, PSID group, PACL acl, PACL sacl) {
    ++writes;
    if (!prep) return ERROR_ACCESS_DENIED;
    if (type != SE_FILE_OBJECT || flags != (DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION) ||
        owner || group || sacl || !acl || !IsValidAcl(acl)) std::abort();
    if (h == &tokenObject) { prep->trace += 'T'; prep->tokenRepaired = true; }
    else if (h == &directoryObject) { prep->trace += 'D'; prep->directoryRepaired = true; }
    else std::abort();
    return ERROR_SUCCESS;
}
}

static BOOL WINAPI fixtureWriteToken(HANDLE h, LPCVOID buffer, DWORD size, LPDWORD written, LPOVERLAPPED overlap) {
    if (!prep || h != &pendingObject || !prep->pendingOpen || size != 64 || overlap ||
        std::string_view(static_cast<const char*>(buffer), size) != std::string(64, 'a')) std::abort();
    prep->trace += 'w';
    *written = size;
    return TRUE;
}
static BOOL WINAPI fixtureFlushToken(HANDLE h) {
    if (!prep || h != &pendingObject || !prep->pendingOpen) std::abort();
    prep->trace += 'f';
    prep->revoked = prep->revoked || prep->revokeOnFlush;
    return !prep->flushFails;
}
static BOOL WINAPI fixtureFileInfo(HANDLE h, FILE_INFO_BY_HANDLE_CLASS klass, LPVOID value, DWORD size) {
    if (!prep || h != &pendingObject || !prep->pendingOpen) std::abort();
    if (klass == FileDispositionInfo) {
        if (size != sizeof(FILE_DISPOSITION_INFO) || !static_cast<FILE_DISPOSITION_INFO*>(value)->DeleteFile || prep->published) std::abort();
        prep->trace += 'x';
        prep->removed = true;
        return TRUE;
    }
    if (klass != FileRenameInfo || size < sizeof(FILE_RENAME_INFO)) std::abort();
    const auto* rename = static_cast<FILE_RENAME_INFO*>(value);
    if (rename->ReplaceIfExists || rename->RootDirectory || rename->FileNameLength != tokPath.size() * sizeof(wchar_t) ||
        size < offsetof(FILE_RENAME_INFO, FileName) + rename->FileNameLength ||
        std::wstring_view(rename->FileName, rename->FileNameLength / sizeof(wchar_t)) != tokPath) std::abort();
    prep->trace += 'r';
    prep->published = !prep->renameFails;
    return prep->published;
}

#define GetSecurityInfo readFixtureDescriptor
#define WriteFile fixtureWriteToken
#define FlushFileBuffers fixtureFlushToken
#define SetFileInformationByHandle fixtureFileInfo
#define SetSecurityInfo fixtureWrite
#define CreateDirectoryW fakeCreateDirectory
#define CreateFileW fakeOpen
#define GetFileInformationByHandle fakeType
#define CloseHandle fakeClose
#include "../native/fan_session_acl.h"
#undef SetFileInformationByHandle
#undef FlushFileBuffers
#undef WriteFile
#undef CloseHandle
#undef GetFileInformationByHandle
#undef CreateFileW
#undef CreateDirectoryW
#undef SetSecurityInfo
#undef GetSecurityInfo

using json = nlohmann::json;
#ifdef YMCC_FAN_DISK_RECEIPT
namespace fspath = std::filesystem;
static bool failReceipt;
static std::mutex g_fanLogMtx;
static const auto fixtureLog = fspath::current_path() / L"fan-lifecycle.log";
static constexpr char fixtureTime[] = "2026-12-10T00:00:00.000";
static std::string nativeLifecycleTimestamp() { return fixtureTime; }
static std::wstring yemancc_data_dir() {
    return (failReceipt ? fixtureLog : fixtureLog.parent_path()).wstring(); // a regular file as parent makes open fail
}
static void rotateOneLogFile(const std::wstring&) {} // rotation is outside this fixture
#define appendFanLifecycleLog appendFixtureFanLogToDisk
#include "fan_lifecycle_writer.inc"
#undef appendFanLifecycleLog
#endif
static unsigned receiptCalls;
#ifndef YMCC_FAN_DISK_RECEIPT
static bool failReceipt;
#endif
static std::string receiptEvent;
static json receipt;
[[maybe_unused]] static void appendFanLifecycleLog(const char* event, json detail) {
    ++receiptCalls;
    receiptEvent = event;
    receipt = std::move(detail);
#ifdef YMCC_FAN_DISK_RECEIPT
    appendFixtureFanLogToDisk(event, receipt);
#else
    if (failReceipt) throw std::runtime_error("fixture-log-sink-unavailable");
#endif
}
#include "fan_prepare_logged.inc"

int main() {
    const ymcc::fan_session_acl::Policy policy;
    LPWSTR rawSid = nullptr;
    if (!ConvertSidToStringSidW(policy.user, &rawSid)) return 2;
    const ymcc::fan_session_acl::Local freeSid(rawSid);
    const std::wstring user(rawSid);
    if (IsWellKnownSid(policy.user, WinLocalSystemSid) || IsWellKnownSid(policy.user, WinBuiltinAdministratorsSid) ||
        IsWellKnownSid(policy.user, WinWorldSid)) return 2; // Distinct principal classes are necessary for these cases.
    const std::wstring currentAllow = L"(A;;FA;;;" + user + L")";
    constexpr auto refusedOwner = "FAN_SESSION_ACL_FOREIGN_OWNER";
    constexpr auto refusedAllow = "FAN_SESSION_ACL_FOREIGN_ALLOW";
    struct Case {
        const char* name;
        std::wstring owner;
        const wchar_t* extra;
        bool mayRepair;
        const char* expected;
        unsigned admissions = 0;
    };
    const Case cases[] = {
        {"current-owner-clean",user,L"",true,""},
        {"system-owner-clean",L"SY",L"",true,""},
        {"administrators-owner-clean",L"BA",L"",true,""},
        {"untrusted-owner-clean",L"WD",L"",true,refusedOwner},
        {"untrusted-owner-before-dacl-rule",L"WD",L"(A;;FR;;;WD)",true,refusedOwner},
        {"system-owner-needs-inherited-repair",L"SY",L"(A;ID;FR;;;WD)",true,refusedOwner},
        {"administrators-owner-needs-inherited-repair",L"BA",L"(A;ID;FR;;;WD)",true,refusedOwner},
        {"trusted-owner-explicit-allow-not-repairable",L"SY",L"(A;;FR;;;WD)",true,refusedAllow},
        {"current-owner-read-only-refuses-inherited-allow",user,L"(A;ID;FR;;;WD)",false,refusedAllow},
        {"current-owner-repair-approaches-write-gate",user,L"(A;ID;FR;;;WD)",true,"fixture-stop-at-write-gate",1},
    };
    unsigned passed = 0;
    for (const auto& row : cases) {
        const std::wstring sddl = L"O:" + row.owner + L"D:" + currentAllow + row.extra;
        descriptor = sddl.c_str();
        reads = writes = 0;
        unsigned admissions = 0;
        std::string_view result;
        std::string error;
        try {
            ymcc::fan_session_acl::inspectAcl(nullptr,policy,[&] {
                ++admissions;
                throw std::runtime_error("fixture-stop-at-write-gate");
            },row.mayRepair,true);
        } catch (const std::exception& e) {
            error = e.what(); result = error;
        }
        const bool ok = result == row.expected && admissions == row.admissions && reads == 1 && writes == 0;
        if (ok) ++passed;
        std::cout << (ok ? "PASS " : "FAIL ") << row.name << " code=" << result
                  << " reads=" << reads << " admission=" << admissions << " writes=" << writes << '\n';
    }
    descriptor = nullptr;
    const std::wstring clean = L"O:" + user + L"D:" + currentAllow;
    const std::wstring repairable = clean + L"(A;ID;FR;;;WD)";
    const std::wstring foreign = L"O:WDD:" + currentAllow;
    const std::wstring explicitAllow = clean + L"(A;;FR;;;WD)";
    struct PrepareCase {
        const char* name;
        std::wstring dir, token;
        bool hasToken;
        const char* error;
        const char* trace;
        unsigned writes;
        const char* object = "";
        bool failSink = false;
        bool stopBeforeWrite = false;
        const char* ownerClass = "current-user";
    };
    const PrepareCase prepareCases[] = {
        {"prepare-foreign-directory-before-token-repair",foreign,repairable,true,refusedOwner,"!td",0,"fan-directory",false,false,"other"},
        {"prepare-system-directory-repair-refused",L"O:SYD:"+currentAllow+L"(A;ID;FR;;;WD)",clean,true,refusedOwner,"!td",0,"fan-directory",false,false,"system"},
        {"prepare-admin-sidecar-repair-refused",clean,L"O:BAD:"+currentAllow+L"(A;ID;FR;;;WD)",true,refusedOwner,"!t",0,"session-sidecar",false,false,"administrators"},
        {"prepare-explicit-directory-allow-before-token-repair",explicitAllow,repairable,true,refusedAllow,"!td",0,"fan-directory"},
        {"prepare-foreign-token-before-directory-repair",repairable,foreign,true,refusedOwner,"!t",0,"session-sidecar",false,false,"other"},
        {"prepare-foreign-directory-token-missing",foreign,clean,false,refusedOwner,"!d",0,"fan-directory",false,false,"other"},
        {"prepare-sidecar-allow-refusal-keeps-error-on-log-failure",clean,explicitAllow,true,refusedAllow,"!t",0,"session-sidecar",true},
        {"prepare-power-cancel-does-not-log-acl-refusal",clean,repairable,true,"fixture-power-revoked","!tdt!",0,"",false,true},
        {"prepare-clean-objects",clean,clean,true,"","!td!",0},
        {"prepare-dir-only-repair",repairable,clean,true,"","!td!Dd!",1},
        {"prepare-token-only-repair",clean,repairable,true,"","!tdt!Ttd!",1},
        {"prepare-both-repair-in-order",repairable,repairable,true,"","!tdt!Ttd!Dd!",2},
    };
#ifdef YMCC_FAN_DISK_RECEIPT
    const auto runDir = fixtureLog.parent_path();
    const auto runName = runDir.filename().wstring();
    const bool retained = runDir.parent_path() == LR"(G:\YeManCC-Work\Testing\YMCC\Evidence)" &&
        runName.starts_with(L"FanAclPrepare-");
    const bool scratch = runDir.parent_path() == LR"(G:\YeManCC-Work\Temp)" &&
        runName.starts_with(L"lc-") && runName.size() == 15 &&
        runName.find_first_not_of(L"0123456789abcdef", 3) == std::wstring::npos;
    if (fspath::canonical(runDir) != runDir || !(retained || scratch) || fspath::exists(fixtureLog)) return 2;
    constexpr char incomplete[] = R"({"event":)";
    {
        std::ofstream seed(fixtureLog, std::ios::binary);
        seed << incomplete;
        seed.close();
        if (!seed) return 2;
    }
    auto expectedDiskRows = json::array();
#endif
    for (const auto& row : prepareCases) {
#ifdef YMCC_FAN_DISK_RECEIPT
        if (*row.object && !row.failSink) expectedDiskRows.push_back({
            {"event","fan-session-acl-refused"},{"time",fixtureTime},
            {"object",row.object},{"reason",row.error},{"ownerClass",row.ownerClass},
            {"pid",GetCurrentProcessId()},
            {"writerProcessCreation100ns",ymcc::sleepfactlog::writerCreation100nsJson()}});
#endif
        PrepareFixture state{row.dir,row.token,clean,row.hasToken,false,false,{}};
        prep = &state;
        reads = writes = receiptCalls = 0;
        receiptEvent.clear(); receipt = nullptr; failReceipt = row.failSink;
        std::string error;
        unsigned admissions = 0;
        json delivered;
        try {
            delivered = fanPrepareFormalSessionLogged([&]() -> json {
                ymcc::fan_session_acl::prepare(root,nullptr,[&] {
                    state.trace += '!';
                    if (++admissions == 2 && row.stopBeforeWrite) throw std::runtime_error("fixture-power-revoked");
                });
                return "fixture-prepare-success";
            });
        }
        catch (const std::exception& e) { error = e.what(); }
        prep = nullptr;
        const bool expectReceipt = *row.object != '\0';
        const bool receiptMatches = expectReceipt
            ? receiptCalls == 1 && receiptEvent == "fan-session-acl-refused" && receipt == json{{"object",row.object},{"reason",row.error},{"ownerClass",row.ownerClass}}
            : receiptCalls == 0 && receiptEvent.empty() && receipt.is_null();
        const bool deliveredMatches = *row.error ? delivered.is_null() : delivered == "fixture-prepare-success";
        const bool ok = error == row.error && state.trace == row.trace && writes == row.writes && receiptMatches && deliveredMatches;
        if (ok) ++passed;
        std::cout << (ok ? "PASS " : "FAIL ") << row.name << " code=" << error
                  << " trace=" << state.trace << " writes=" << writes
                  << " receipts=" << receiptCalls << " object=" << receipt.dump() << '\n';
    }
    const std::string publish(64, 'a');
    struct PublishCase {
        const char* name;
        const std::wstring& acl;
        const char* error;
        const char* trace;
        bool revokeAcl = false, revokeFlush = false, flushFails = false, renameFails = false, refuseAcl = false;
    };
    const PublishCase publishCases[] = {
        {"pending-owner-refusal-no-content",foreign,refusedOwner,"!d!npxc",false,false,false,false,true},
        {"pending-allow-refusal-no-content",explicitAllow,refusedAllow,"!d!npxc",false,false,false,false,true},
        {"pending-revoke-after-acl-before-content",clean,"fixture-power-revoked","!d!np!xc",true},
        {"pending-revoke-after-flush-never-renames",clean,"fixture-power-revoked","!d!np!wf!xc",false,true},
        {"pending-flush-refuses-and-removes-own-temp",clean,"FAN_SESSION_TOKEN_WRITE_FAILED","!d!np!wfxc",false,false,true},
        {"pending-rename-refuses-and-removes-own-temp",clean,"FAN_SESSION_TOKEN_PUBLISH_FAILED","!d!np!wf!rxc",false,false,false,true},
        {"pending-publishes-verified-handle-without-replace",clean,"","!d!np!wf!rc"},
    };
    for (const auto& row : publishCases) {
        PrepareFixture state{clean,clean,clean,false,false,false,{},row.acl.c_str()};
        state.revokeOnAcl = row.revokeAcl;
        state.revokeOnFlush = row.revokeFlush;
        state.flushFails = row.flushFails;
        state.renameFails = row.renameFails;
        prep = &state;
        reads = writes = receiptCalls = 0;
        receiptEvent.clear(); receipt = nullptr; failReceipt = false;
        const char* ownerClass = row.error == refusedOwner ? "other" : "current-user";
#ifdef YMCC_FAN_DISK_RECEIPT
        if (row.refuseAcl) expectedDiskRows.push_back({{"event","fan-session-acl-refused"},{"time",fixtureTime},
            {"object","pending-sidecar"},{"reason",row.error},{"ownerClass",ownerClass},{"pid",GetCurrentProcessId()},
            {"writerProcessCreation100ns",ymcc::sleepfactlog::writerCreation100nsJson()}});
#endif
        std::string error;
        try {
            fanPrepareFormalSessionLogged([&]() -> json {
                ymcc::fan_session_acl::prepare(root,&publish,[&] {
                    state.trace += '!';
                    if (state.revoked) throw std::runtime_error("fixture-power-revoked");
                });
                return nullptr;
            });
        } catch (const std::exception& e) { error = e.what(); }
        prep = nullptr;
        const bool receiptMatches = row.refuseAcl
            ? receiptCalls == 1 && receiptEvent == "fan-session-acl-refused" && receipt == json{{"object","pending-sidecar"},{"reason",row.error},{"ownerClass",ownerClass}}
            : receiptCalls == 0 && receiptEvent.empty() && receipt.is_null();
        const bool ok = error == row.error && state.trace == row.trace && writes == 0 &&
            !state.pendingOpen && state.published == !*row.error && state.removed == bool(*row.error) && receiptMatches;
        if (ok) ++passed;
        std::cout << (ok ? "PASS " : "FAIL ") << row.name << " code=" << error << " trace=" << state.trace
                  << " receipts=" << receiptCalls << " object=" << receipt.dump() << '\n';
    }
#ifdef YMCC_FAN_DISK_RECEIPT
    const auto check = [&](bool ok, const char* label) {
        if (ok) ++passed;
        std::cout << (ok ? "PASS " : "FAIL ") << label << '\n';
    };
    std::ifstream saved(fixtureLog, std::ios::binary);
    std::string line;
    const bool originalTailKept = std::getline(saved, line) && line == incomplete;
    auto actualDiskRows = json::array();
    bool everyRowTerminated = true;
    while (std::getline(saved, line)) {
        everyRowTerminated &= !saved.eof();
        actualDiskRows.push_back(json::parse(line, nullptr, false));
        std::cout << "DISK " << line << '\n';
    }
    check(originalTailKept && everyRowTerminated, "disk-preserves-partial-tail-separates-new-rows");
    check(expectedDiskRows.size() == 8 && actualDiskRows == expectedDiskRows &&
          !ymcc::sleepfactlog::writerCreation100nsJson().is_null(), "disk-exact-fixed-payload-and-writer-identity");
    const auto buckets = ymcc::logging::fanLifecycleLogFailureEvidence().snapshot().at("buckets");
    unsigned failureCount = 0;
    bool loggedOpenFailure = false;
    for (const auto& bucket : buckets) {
        failureCount += bucket.at("observedFailures").get<unsigned>();
        if (bucket.at("stage") == "open-or-boundary-failure")
            loggedOpenFailure = bucket.at("observedFailures") == 1 && bucket.at("firstEvent") == "fan-session-acl-refused";
    }
    check(failureCount == 1 && loggedOpenFailure, "disk-open-failure-is-tallied-without-replacing-refusal");
    constexpr auto count = std::size(cases) + std::size(prepareCases) + std::size(publishCases) + 3;
#else
    constexpr auto count = std::size(cases) + std::size(prepareCases) + std::size(publishCases);
#endif
    std::cout << "SUMMARY cases=" << count << " passed=" << passed << '\n';
    return passed == count ? 0 : 1;
}
