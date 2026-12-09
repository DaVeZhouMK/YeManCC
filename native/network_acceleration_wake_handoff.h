#pragma once
#include <array>
#include <algorithm>
#include <limits>
#include <string>
#include <string_view>
#include <bcrypt.h>
#include "sleep_power_revocation.h"
#include "rtss_logon_request.h"
#pragma comment(lib,"bcrypt.lib")

namespace ymcc::networklogon {
using DemandKey=std::array<unsigned char,16>;
inline constexpr bool keyed(const DemandKey& key) noexcept {return key!=DemandKey{};}
inline constexpr std::wstring_view demandArgumentPrefix=L"--network-wake-ticket=";
inline constexpr bool parseDemandArgument(std::wstring_view option,DemandKey& output) noexcept {
    output={};
    if(!option.starts_with(demandArgumentPrefix)||option.size()!=demandArgumentPrefix.size()+32)return false;
    const auto value=option.substr(demandArgumentPrefix.size());
    const auto hex=[](wchar_t c) constexpr {
        return c>=L'0'&&c<=L'9'?c-L'0':c>=L'a'&&c<=L'f'?c-L'a'+10:-1;
    };
    DemandKey key{};
    for(std::size_t i=0;i<key.size();++i){
        const auto hi=hex(value[2*i]),lo=hex(value[2*i+1]);
        if(hi<0||lo<0)return false;
        key[i]=static_cast<unsigned char>((hi<<4)|lo);
    }
    if(!keyed(key))return false;
    output=key;return true;
}
inline std::wstring encodeDemandKey(const DemandKey& key) {
    if(!keyed(key))return {};
    static constexpr wchar_t hex[]=L"0123456789abcdef";
    std::wstring value(32,L'0');
    for(std::size_t i=0;i<key.size();++i){value[2*i]=hex[key[i]>>4];value[2*i+1]=hex[key[i]&15];}
    return value;
}

struct DemandOriginal final {
    const sleeppower::SharedPowerV1 power;
    const rtsslogon::Clock started;
    const ULONGLONG expires;
    const sleeppower::RevocationMirrors::Registration registration;
    bool current(sleeppower::Reader reader,rtsslogon::Clock now) const noexcept {
        // A late producer notice cannot turn a pre-sleep ticket into a new request.
        return now.tickMs<expires&&rtsslogon::continuous(started,now)&&registration&&!registration.cancelled()&&
            sleeppower::powerPublicationCurrent(reader,power)&&!registration.cancelled();
    }
};

// Native-owned, one pending request per slot. No waits, worker authentication
// or power source. The verified pipe must supply the exact slot and random key.
class DemandHandoffs final {
    struct Offer {DemandKey key{};std::shared_ptr<const DemandOriginal> original;};
    std::array<Offer,2> pending_{};
    std::mutex mutex_;
public:
    static constexpr ULONGLONG lifetimeMs=3000;
    DemandKey issue(unsigned slot,sleeppower::Reader reader,sleeppower::RevocationMirrors& owner,
                   const sleeppower::SharedPowerV1& original,
                                      const sleeppower::RevocationMirrors::Registration& originalRegistration,rtsslogon::Clock now,
                   ULONGLONG originalDeadline=0) noexcept {
        try {
            if(slot>=pending_.size()||!now.tickMs||!now.awake100ns||now.tickMs>(std::numeric_limits<ULONGLONG>::max)()-lifetimeMs||
               !originalRegistration||originalRegistration.cancelled()||!sleeppower::powerPublicationCurrent(reader,original))return {};
            auto registration=owner.observe(reader,original);
            if(!registration||registration.cancelled())return {};
            DemandKey key{};
            if(BCryptGenRandom(nullptr,key.data(),static_cast<ULONG>(key.size()),BCRYPT_USE_SYSTEM_PREFERRED_RNG)<0||!keyed(key))return {};
            const auto localDeadline=now.tickMs+lifetimeMs;
            const auto expires=originalDeadline?(std::min)(localDeadline,originalDeadline):localDeadline;
            auto lease=std::shared_ptr<const DemandOriginal>(new DemandOriginal{original,now,expires,std::move(registration)});
            std::lock_guard hold(mutex_);
            auto& slotOffer=pending_[slot];
            if((slotOffer.original&&slotOffer.original->current(reader,now))||!lease->current(reader,now)||originalRegistration.cancelled())return {};
            slotOffer={key,std::move(lease)};
            return key;
        }catch(...){return {};}
    }
    std::shared_ptr<const DemandOriginal> take(unsigned slot,const DemandKey& key,
            sleeppower::Reader reader,rtsslogon::Clock now) noexcept {
        if(slot>=pending_.size()||!keyed(key))return {};
        std::shared_ptr<const DemandOriginal> lease;
        {
            std::lock_guard hold(mutex_);
            auto& offer=pending_[slot];
            if(offer.key!=key)return {};
            lease=std::move(offer.original);
            offer.key={}; // Even a denied matching claim is single-use.
        }
        if(!lease||!lease->current(reader,now))return {};
        return lease;
    }
    void discard(unsigned slot,const DemandKey& key) noexcept {
        if(slot>=pending_.size()||!keyed(key))return;
        std::lock_guard hold(mutex_);
        auto& offer=pending_[slot];
        if(offer.key==key)offer={};
    }
};
}
