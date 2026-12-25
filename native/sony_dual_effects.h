#pragma once
#include "sony_dual_input.h"

namespace ymcc::sonydual {
// Decoding is deliberately separate from write authority. An accepted Host
// ACK is not evidence of a writable, owned physical collection.
struct Effects {
    uint64_t revision{};
    BYTE mask{};
    std::array<BYTE,22> data{};
    bool rumble{};
    BYTE left{},right{};
};
inline bool readEffects(const json& reply,uint64_t binding,uint64_t source,uint64_t after,Effects& out) {
    const auto it=reply.find("sonyDualEffects");
    if(!binding || !source || it==reply.end() || !it->is_object() || it->size()!=5)return false;
    const auto word=[&](const char* key)->uint64_t {
        const auto value=it->find(key);
        return value!=it->end() && value->is_number_unsigned() ? value->get<uint64_t>() : 0;
    };
    const auto revision=word("revision"),mask=word("mask");
    if(word("binding")!=binding || word("source")!=source || revision<=after ||
       (mask!=4 && mask!=8 && mask!=12))return false;
    const auto raw=it->find("effects");
    if(raw==it->end() || !raw->is_string())return false;
    const auto& hex=raw->get_ref<const std::string&>();
    if(hex.size()!=44)return false;
    auto digit=[](char c){return c>='0' && c<='9'?c-'0':c>='A' && c<='F'?c-'A'+10:-1;};
    Effects next{revision,static_cast<BYTE>(mask)};
    for(unsigned i=0;i<22;++i) {
        const int hi=digit(hex[2*i]),lo=digit(hex[2*i+1]);
        if(hi<0 || lo<0)return false;
        next.data[i]=static_cast<BYTE>(16*hi+lo);
        if(!(mask&(i<11?4:8)) && next.data[i])return false;
    }
    out=next;
    return true;
}
struct Output {
    std::array<BYTE,78> bytes{};
    unsigned size{};
};
inline Output encodeEffects(unsigned pid,Link transport,unsigned outputLength,unsigned sequence,
                            const Effects& update) {
    Output r{};
    if((pid!=0x0ce6 && pid!=0x0df2) || (!update.mask && !update.rumble) || (update.mask&~12u))return {};
    const bool bt=transport==Link::bluetooth;
    if(bt ? outputLength!=78 : (transport!=Link::usb || (outputLength!=48 && outputLength!=63 && outputLength!=64)))return {};
    r.size=outputLength;
    r.bytes[0]=bt?0x31:0x02;
    if(bt) { r.bytes[1]=static_cast<BYTE>((sequence&15)<<4); r.bytes[2]=0x10; }
    auto* body=r.bytes.data()+(bt?3:1);
    body[0]=update.mask;
    if(update.rumble) {
        body[0]|=3; // compatible vibration, no audio/LED/microphone changes
        body[2]=update.right;
        body[3]=update.left;
    }
    for(unsigned i:{0u,11u}) {
        if(!(update.mask&(i?8:4)))continue;
        memcpy(body+10+i,update.data.data()+i,11);
    }
    if(bt) {
        const auto crc=reportCrc(r.bytes.data(),0xa2);
        memcpy(r.bytes.data()+74,&crc,4);
    }
    return r;
}
// A Bluetooth transport request only. Enable flags, motors, adaptive
// triggers, audio, microphone and LED fields are all zero.
inline Output bluetoothRequest(unsigned pid,unsigned length,unsigned sequence) {
    if((pid!=0x0ce6 && pid!=0x0df2) || length!=78)return {};
    Output packet{};
    packet.size=78;
    packet.bytes[0]=0x31;
    packet.bytes[1]=static_cast<BYTE>((sequence&15)<<4);
    packet.bytes[2]=0x10;
    const auto crc=reportCrc(packet.bytes.data(),0xa2);
    memcpy(packet.bytes.data()+74,&crc,4);
    return packet;
}
inline Effects releaseEffects() {
    Effects off{};
    off.mask=12;
    off.data[0]=off.data[11]=5;
    return off;
}
}
