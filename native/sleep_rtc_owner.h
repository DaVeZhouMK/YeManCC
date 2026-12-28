#pragma once
#include <atomic>
#include <windows.h>

namespace ymcc::rtcowner {
// Same interactive session only. Ownership is the existence of the named
// object, not thread-affine mutex ownership. Never wait, signal or inherit it.
// A process exit releases its handle; OS/user policy is still authoritative.
inline constexpr wchar_t ownerName[]=LR"(Local\YeManCC.RTC.1cb8b882.bd3b718a.v1)";
inline constexpr GUID plan={0x1cb8b882,0xa900,0x4b9f,{0x9b,0xac,0x99,0xd1,0x51,0xe6,0x44,0x41}};
inline constexpr GUID setting={0xbd3b718a,0x0680,0x4d9d,{0x8a,0xb2,0xe1,0xd2,0xb4,0xac,0x80,0x6d}};
inline std::atomic<bool> occupied{false};
class Reservation {
    HANDLE token=nullptr;
public:
    Reservation()=default;
    Reservation(const Reservation&)=delete;
    Reservation& operator=(const Reservation&)=delete;
    bool acquire() noexcept {
        if(token)return true;
        bool free=false;
        if(!occupied.compare_exchange_strong(free,true,std::memory_order_acq_rel))return false;
        SetLastError(ERROR_SUCCESS);
        const auto h=CreateMutexW(nullptr,FALSE,ownerName);
        const auto status=GetLastError();
        if(!h || status==ERROR_ALREADY_EXISTS){
            if(h)CloseHandle(h);
            occupied.store(false,std::memory_order_release);
            return false;
        }
        token=h;
        return true;
    }
    bool admit(const GUID& scheme,const GUID& leaf) noexcept {
        return !IsEqualGUID(scheme,plan)||!IsEqualGUID(leaf,setting)||acquire();
    }
    void release() noexcept {
        if(token){
            CloseHandle(token);
            token=nullptr;
            occupied.store(false,std::memory_order_release);
        }
    }
    ~Reservation(){release();}
};
}

