#pragma once
#include "protocol.h"
#include "../sleep_power_remote_transport.h"

namespace ymcc::rtss {
// Distinct from the legacy mutation tag. No pointers/handles or inner HWND
// cross the ABI. Decode establishes shape/intent only; not producer trust.
inline constexpr ULONG_PTR kOverlayPowerCopyDataTag=0x594D5331, kOverlayPowerStatusTag=0x594D5332, kOverlayPowerFactsTag=0x594D5333;
static_assert(kOverlayPowerCopyDataTag!=kCopyDataTag&&kOverlayPowerStatusTag!=kCopyDataTag&&kOverlayPowerFactsTag!=kCopyDataTag);
inline constexpr std::uint32_t kOverlayPowerWireVersion=2;
struct OverlayPowerPacket {
    sleeppower::remote::DescriptorV1 binding;
    Packet command;
    std::uint32_t version=kOverlayPowerWireVersion;
    std::uint16_t pipe[160]{};
};
static_assert(sizeof(OverlayPowerPacket)==528);
static_assert(offsetof(OverlayPowerPacket,command)==128);
static_assert(offsetof(OverlayPowerPacket,pipe)==208);
inline std::uint64_t overlayCommandKey(const Packet& request) noexcept {
    if(request.version!=kVersion||!request.requestId)return 0;
    std::uint64_t layout=0;
    switch(request.command){
    case Command::Load:
        if(!allowedLayout(request.layout))return 0;
        if(!std::strcmp(request.layout,"YeManOBS-W-1.ovl"))layout=1;
        else if(!std::strcmp(request.layout,"YeManOBS-L-1.ovl"))layout=2;
        else if(!std::strcmp(request.layout,"YeManOBS-JJ-1.ovl"))layout=3;
        else layout=4; // Empty.ovl from the same allowlist.
        break;
    case Command::HideOsd:case Command::ShowOsd:case Command::ApplyOsdSupport:
        if(request.layout[0])return 0;
        break;
    default:return 0;
    }
    return (std::uint64_t{request.requestId}<<32)|(std::uint64_t{static_cast<std::uint32_t>(request.command)}<<8)|layout;
}
inline bool decodeOverlayPowerPacket(const OverlayPowerPacket& wire,sleeppower::remote::RemoteOfferV1& offer) noexcept {
    using namespace sleeppower::remote;
    offer={};const auto& binding=wire.binding;const auto key=overlayCommandKey(wire.command);
    if(wire.version!=kOverlayPowerWireVersion||!key||!binding.request.low||binding.request.high!=key||
       binding.purpose!=Purpose::RtssOverlayCommand||binding.size!=sizeof binding||binding.version!=sleeppower::remote::kVersion||binding.reserved||
       !nonzeroKey(binding.scope)||!binding.provider.pid||!binding.provider.birth100ns||!binding.consumer.pid||!binding.consumer.birth100ns||
       binding.provider.session!=binding.consumer.session||!sleeppower::powerAdmitted(binding.captured))return false;
    try{
        std::wstring stem;bool terminated=false;
        for(const auto ch:wire.pipe){
            if(!ch){terminated=true;continue;}
            if(terminated||ch>127)return false;
            stem.push_back(static_cast<wchar_t>(ch));
        }
        // A full 160-character stem can be encoded without a terminator.
        if(!validTransportStem(stem))return false;
        offer={std::move(stem),binding};return true;
    }catch(...){return false;}
}
inline bool encodeOverlayPowerPacket(const Packet& command,const sleeppower::remote::RemoteOfferV1& offer,
                                    OverlayPowerPacket& wire) noexcept {
    if(!sleeppower::remote::validTransportStem(offer.pipeName))return false;
    OverlayPowerPacket encoded;encoded.command=command;encoded.binding=offer.binding;
    for(std::size_t i=0;i<offer.pipeName.size();++i)encoded.pipe[i]=static_cast<std::uint16_t>(offer.pipeName[i]);
    sleeppower::remote::RemoteOfferV1 checked;
    if(!decodeOverlayPowerPacket(encoded,checked))return false;
    wire=encoded;return true;
}
}
