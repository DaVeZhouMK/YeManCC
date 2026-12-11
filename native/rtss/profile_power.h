#pragma once
#include <windows.h>
#include <cstdint>
#include <cwchar>
#include <limits>

namespace ymcc::rtss {
inline constexpr wchar_t kProfileScopeArgument[]=L"--ymcc-rtss-profile-scope-v1";
// UpdateProfiles returned; scoped request retired before GUI refresh. It is
// not a retryable UpdateProfiles failure or proof that the window refreshed.
inline constexpr DWORD kProfileDispatchedUiRetired=0x214D5301;
// UpdateProfiles returned; no window notification was attempted.
inline constexpr DWORD kProfileDispatchedUiNotAttempted=0x214D5302;
// UpdateProfiles returned; the window send did not complete successfully.
inline constexpr DWORD kProfileDispatchedUiSendIncomplete=0x214D5303;
class ProfilePower final {
    HANDLE owner_=nullptr,cancel_=nullptr;
    static HANDLE inherited(const wchar_t* text) noexcept {
        if(!text||!*text||*text==L'0')return nullptr;
        std::uintptr_t n=0;
        for(auto p=text;*p;++p){
            if(*p<L'0'||*p>L'9')return nullptr;
            const auto digit=static_cast<std::uintptr_t>(*p-L'0');
            if(n>((std::numeric_limits<std::uintptr_t>::max)()-digit)/10)return nullptr;
            n=n*10+digit;
        }
        const auto value=reinterpret_cast<HANDLE>(n);DWORD flags=0;
        return value!=INVALID_HANDLE_VALUE&&GetHandleInformation(value,&flags)&&(flags&HANDLE_FLAG_INHERIT)?value:nullptr;
    }
public:
    bool bind(const wchar_t* owner,const wchar_t* cancel) noexcept {
        owner_=inherited(owner);cancel_=inherited(cancel);
        if(!owner_||!cancel_||owner_==cancel_){owner_=cancel_=INVALID_HANDLE_VALUE;return false;}
        const DWORD pid=GetProcessId(owner_);
        if(!pid||pid==GetCurrentProcessId()){owner_=cancel_=INVALID_HANDLE_VALUE;return false;}
        return current();
    }
    bool current() const noexcept {
        return (!owner_&&!cancel_) ||
            (owner_&&cancel_&&WaitForSingleObject(owner_,0)==WAIT_TIMEOUT&&WaitForSingleObject(cancel_,0)==WAIT_TIMEOUT);
    }
};
}
