#pragma once

#include <windows.h>
#include <aclapi.h>
#include <sddl.h>
#include <cstring>
#include <functional>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

namespace ymcc::fan_session_acl {
struct Handle {
    HANDLE value = INVALID_HANDLE_VALUE;
    ~Handle() { if (value != INVALID_HANDLE_VALUE) CloseHandle(value); }
    Handle() = default;
    explicit Handle(HANDLE h) : value(h) {}
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
};
struct LocalRelease { void operator()(void* p) const { LocalFree(p); } };
using Local = std::unique_ptr<void, LocalRelease>;

struct Policy {
    std::vector<ULONG_PTR> token;
    PSID user{};

    Policy() {
        Handle processToken;
        DWORD bytes = 0;
        if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &processToken.value)) fail();
        GetTokenInformation(processToken.value, TokenUser, nullptr, 0, &bytes);
        if (!bytes) fail();
        token.resize((bytes + sizeof(ULONG_PTR) - 1) / sizeof(ULONG_PTR));
        if (!GetTokenInformation(processToken.value, TokenUser, token.data(), bytes, &bytes)) fail();
        user = reinterpret_cast<TOKEN_USER*>(token.data())->User.Sid;
    }
    static void fail() { throw std::runtime_error("FAN_SESSION_ACL_IDENTITY_UNAVAILABLE"); }
    bool trusted(PSID sid) const {
        return EqualSid(sid, user) || IsWellKnownSid(sid, WinLocalSystemSid) || IsWellKnownSid(sid, WinBuiltinAdministratorsSid);
    }
    const char* ownerClass(PSID sid) const {
        if (EqualSid(sid, user)) return "current-user";
        if (IsWellKnownSid(sid, WinLocalSystemSid)) return "system";
        if (IsWellKnownSid(sid, WinBuiltinAdministratorsSid)) return "administrators";
        return "other";
    }
    Local descriptor(bool directory) const {
        LPWSTR sid = nullptr;
        if (!ConvertSidToStringSidW(user, &sid)) fail();
        Local freeSid(sid);
        const std::wstring inheritance = directory ? L"OICI" : L"";
        const std::wstring prefix = L"(A;" + inheritance + L";FA;;;";
        const std::wstring sddl = std::wstring(L"O:") + sid + L"D:P" +
            prefix + sid + L")" + prefix + L"SY)" + prefix + L"BA)";
        PSECURITY_DESCRIPTOR sd = nullptr;
        if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl.c_str(), SDDL_REVISION_1, &sd, nullptr)) fail();
        return Local(sd);
    }
};

inline void inspectType(HANDLE h, bool directory) {
    BY_HANDLE_FILE_INFORMATION info{};
    if (!GetFileInformationByHandle(h, &info) ||
        (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) ||
        !!(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != directory ||
        (!directory && info.nNumberOfLinks != 1))
        throw std::runtime_error("FAN_SESSION_ACL_UNSAFE_OBJECT");
}

enum class AclWrite { Enabled, Preflight };
// Fixed labels only: never carry a credential, path, or SID into a receipt.
enum class AclObject { Unspecified, Directory, Sidecar, PendingSidecar };
struct AclRefusal : std::runtime_error {
    AclObject object;
    const char* ownerClass;
    AclRefusal(const char* reason, AclObject target, const char* owner) :
        std::runtime_error(reason), object(target), ownerClass(owner) {}
    const char* objectName() const noexcept {
        switch (object) {
        case AclObject::Directory: return "fan-directory";
        case AclObject::Sidecar: return "session-sidecar";
        case AclObject::PendingSidecar: return "pending-sidecar";
        default: return "unspecified";
        }
    }
};

// Return whether the observed ACL needed an allowed repair. Preflight never
// writes; a subsequent repair must inspect the held object again.
inline bool inspectAcl(HANDLE h, const Policy& policy, const std::function<void()>& check,
    bool mayRepair, bool directory = false, AclWrite write = AclWrite::Enabled,
    AclObject object = AclObject::Unspecified) {
    PACL acl = nullptr;
    PSID owner = nullptr;
    PSECURITY_DESCRIPTOR sd = nullptr;
    const DWORD result = GetSecurityInfo(h, SE_FILE_OBJECT,
        OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION, &owner, nullptr, &acl, nullptr, &sd);
    Local freeSd(sd);
    if (result != ERROR_SUCCESS || !owner || !acl || !IsValidAcl(acl))
        throw std::runtime_error("FAN_SESSION_ACL_UNREADABLE");
    if (!policy.trusted(owner)) throw AclRefusal("FAN_SESSION_ACL_FOREIGN_OWNER", object, policy.ownerClass(owner));

    const DWORD retainedBytes = acl->AclSize + sizeof(ACCESS_ALLOWED_ACE) + GetLengthSid(policy.user);
    if (retainedBytes > MAXWORD) throw std::runtime_error("FAN_SESSION_ACL_INVALID");
    std::vector<DWORD> memory((retainedBytes + sizeof(DWORD) - 1) / sizeof(DWORD));
    const auto retained = reinterpret_cast<PACL>(memory.data());
    if (!InitializeAcl(retained, retainedBytes, ACL_REVISION))
        throw std::runtime_error("FAN_SESSION_ACL_INVALID");
    bool repair = false;
    for (DWORD i = 0; i < acl->AceCount; ++i) {
        void* entry = nullptr;
        if (!GetAce(acl, i, &entry)) throw std::runtime_error("FAN_SESSION_ACL_INVALID");
        auto* ace = static_cast<ACE_HEADER*>(entry);
        if (ace->AceType != ACCESS_ALLOWED_ACE_TYPE && ace->AceType != ACCESS_DENIED_ACE_TYPE)
            throw std::runtime_error("FAN_SESSION_ACL_UNSUPPORTED_RULE");
        const auto sid = static_cast<PSID>(&static_cast<ACCESS_ALLOWED_ACE*>(entry)->SidStart);
        if (ace->AceType == ACCESS_ALLOWED_ACE_TYPE && !policy.trusted(sid)) {
            if (!(ace->AceFlags & INHERITED_ACE) || !mayRepair)
                throw AclRefusal("FAN_SESSION_ACL_FOREIGN_ALLOW", object, policy.ownerClass(owner));
            repair = true;
            continue;
        }
        if (!AddAce(retained, ACL_REVISION, MAXDWORD, entry, ace->AceSize))
            throw std::runtime_error("FAN_SESSION_ACL_INVALID");
    }
    if (!repair) return false;
    // Do not normalize explicit policy or change a different owner's ACL.
    if (!EqualSid(owner, policy.user)) throw AclRefusal("FAN_SESSION_ACL_FOREIGN_OWNER", object, policy.ownerClass(owner));
    for (DWORD i = 0; i < retained->AceCount; ++i) {
        void* entry = nullptr;
        if (!GetAce(retained, i, &entry)) throw std::runtime_error("FAN_SESSION_ACL_INVALID");
        static_cast<ACE_HEADER*>(entry)->AceFlags &= ~INHERITED_ACE;
    }
    // The owner may have received access solely through the removed group.
    // Append the direct grant after retained denies and never grant a new group.
    if (!AddAccessAllowedAceEx(retained, ACL_REVISION, directory ? OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE : 0,
        FILE_ALL_ACCESS, policy.user)) throw std::runtime_error("FAN_SESSION_ACL_INVALID");
    if (write == AclWrite::Preflight) return true;
    check();
    if (SetSecurityInfo(h, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
        nullptr, nullptr, retained, nullptr) != ERROR_SUCCESS)
        throw std::runtime_error("FAN_SESSION_ACL_REPAIR_FAILED");
    inspectAcl(h, policy, check, false, directory, AclWrite::Enabled, object);
    return true;
}

inline bool missing(DWORD error) { return error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND; }

inline void prepare(const std::wstring& applicationDirectory, const std::string* publish,
    const std::function<void()>& check) {
    if (publish && (publish->size() != 64 || publish->find_first_not_of("0123456789abcdefABCDEF") != std::string::npos))
        throw std::runtime_error("FAN_SESSION_TOKEN_INVALID");
    const Policy policy;
    const Handle parent(CreateFileW(applicationDirectory.c_str(), FILE_READ_ATTRIBUTES,
        FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING,
        FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr));
    inspectType(parent.value, true);
    const auto directory = applicationDirectory + L"\\fan-host";
    const auto tokenPath = directory + L"\\YeManFanHost.session";
    const auto dirSd = policy.descriptor(true);
    SECURITY_ATTRIBUTES dirSecurity{sizeof(SECURITY_ATTRIBUTES), dirSd.get(), FALSE};
    check();
    // Hold each object without FILE_SHARE_DELETE for the operation. Open the
    // token before repairing the directory, so its original inherited ACL is
    // checked independently and a substituted link is never followed.
    if (!CreateDirectoryW(directory.c_str(), &dirSecurity) && GetLastError() != ERROR_ALREADY_EXISTS)
        throw std::runtime_error("FAN_SESSION_ACL_DIRECTORY_CREATE_FAILED");
    constexpr DWORD rights = READ_CONTROL | WRITE_DAC | FILE_READ_ATTRIBUTES;
    constexpr DWORD share = FILE_SHARE_READ | FILE_SHARE_WRITE;
    constexpr DWORD openFlags = FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT;
    // MAXIMUM_ALLOWED prevents SetSecurityInfo propagation to other children.
    const Handle dir(CreateFileW(directory.c_str(), MAXIMUM_ALLOWED, share, nullptr, OPEN_EXISTING, openFlags, nullptr));
    inspectType(dir.value, true);
    const Handle tokenFile(CreateFileW(tokenPath.c_str(), rights, FILE_SHARE_READ, nullptr, OPEN_EXISTING, openFlags, nullptr));
    const bool exists = tokenFile.value != INVALID_HANDLE_VALUE;
    if (exists) inspectType(tokenFile.value, false);
    else if (!missing(GetLastError())) throw std::runtime_error("FAN_SESSION_ACL_TOKEN_OPEN_FAILED");

    if (publish && exists) throw std::runtime_error("FAN_SESSION_TOKEN_ALREADY_EXISTS");
    if (exists && inspectAcl(tokenFile.value, policy, check, true, false, AclWrite::Preflight, AclObject::Sidecar)) {
        // A directory policy denial must not leave a partially repaired
        // sidecar. Validate both original ACLs before the first repair.
        inspectAcl(dir.value, policy, check, true, true, AclWrite::Preflight, AclObject::Directory);
        inspectAcl(tokenFile.value, policy, check, true, false, AclWrite::Enabled, AclObject::Sidecar);
    }
    inspectAcl(dir.value, policy, check, true, true, AclWrite::Enabled, AclObject::Directory);
    if (!publish) { check(); return; }

    const auto fileSd = policy.descriptor(false);
    SECURITY_ATTRIBUTES fileSecurity{sizeof(SECURITY_ATTRIBUTES), fileSd.get(), FALSE};
    const auto temp = tokenPath + L".private." + std::to_wstring(GetCurrentProcessId()) + L"." +
        std::to_wstring(GetTickCount64());
    check();
    const Handle pending(CreateFileW(temp.c_str(), GENERIC_WRITE | READ_CONTROL | DELETE,
        0, &fileSecurity, CREATE_NEW, FILE_FLAG_WRITE_THROUGH, nullptr));
    if (pending.value == INVALID_HANDLE_VALUE) throw std::runtime_error("FAN_SESSION_TOKEN_CREATE_FAILED");
    try {
        inspectType(pending.value, false);
        inspectAcl(pending.value, policy, check, false, false, AclWrite::Enabled, AclObject::PendingSidecar);
        // The ACL/type observations may have crossed a power-generation change.
        // Do not put credentials in the pending file under a retired request.
        check();
        DWORD written = 0;
        if (!WriteFile(pending.value, publish->data(), 64, &written, nullptr) || written != 64 ||
            !FlushFileBuffers(pending.value))
            throw std::runtime_error("FAN_SESSION_TOKEN_WRITE_FAILED");
        const auto nameBytes = tokenPath.size() * sizeof(wchar_t);
        const auto bytes = sizeof(FILE_RENAME_INFO) + nameBytes;
        std::vector<ULONG_PTR> buffer((bytes + sizeof(ULONG_PTR) - 1) / sizeof(ULONG_PTR));
        auto* rename = reinterpret_cast<FILE_RENAME_INFO*>(buffer.data());
        rename->FileNameLength = static_cast<DWORD>(nameBytes);
        std::memcpy(rename->FileName, tokenPath.c_str(), nameBytes + sizeof(wchar_t));
        check();
        // Rename the verified handle, not the temporary filename. No replace.
        if (!SetFileInformationByHandle(pending.value, FileRenameInfo, rename, static_cast<DWORD>(bytes)))
            throw std::runtime_error("FAN_SESSION_TOKEN_PUBLISH_FAILED");
    } catch (...) {
        FILE_DISPOSITION_INFO remove{TRUE};
        SetFileInformationByHandle(pending.value, FileDispositionInfo, &remove, sizeof(remove));
        throw;
    }
}
}
