#pragma once
#include <cstdint>

namespace ymcc::sonydual {
// Signed sensor counts are kept together with their original device clock.
// No independent sensor poll, OEM matrix or cached chassis orientation.
struct Motion {
    std::int16_t gyro[3]{},accel[3]{};
    std::uint32_t clock{};
    bool present() const noexcept {
        return gyro[0] || gyro[1] || gyro[2] || accel[0] || accel[1] || accel[2];
    }
};
inline Motion decodeMotion(const unsigned char* body) noexcept {
    const auto word=[&](int i){return static_cast<std::uint16_t>(body[i]|(body[i+1]<<8));};
    Motion m{};
    for(int i=0;i<3;++i) {
        m.gyro[i]=static_cast<std::int16_t>(word(15+2*i));
        m.accel[i]=static_cast<std::int16_t>(word(21+2*i));
    }
    m.clock=word(27)|(std::uint32_t{word(29)}<<16);
    return m;
}
// Only the full DualSense USB and CRC-checked enhanced Bluetooth formats
// carry the common 63-byte input body. No borrowing padding from BT ID 1.
struct Surface {
    struct Contact {
        bool down{};
        short x{},y{};
    } first{},second{};
    unsigned char buttons{}; // existing Edge wire: Mute, LFn, LB, RFn, RB
    bool full{},validContacts{},click{};
    Motion motion{};
    // Unlike contacts/IMU, trigger pressure and its digital confirmation
    // are present even on a DualSense Bluetooth short report.
    struct Triggers {
        unsigned char left{},right{},pressed{};
        bool known{};
    } triggers{};
    bool touching() const {return first.down || second.down;}
    bool controlsReleased() const {
        return !triggers.pressed && !click && (!full || (validContacts && !touching() && !buttons));
    }
};

// Caller: decode(), after exact type/length/CRC checks. The coordinates
// invert InputHost.WriteSonyContact (signed Y is up in the YMCC frame).
inline Surface decodeSurface(unsigned pid,const unsigned char* body) {
    Surface s{};
    if(!body || (pid!=0x0ce6 && pid!=0x0df2))return s;
    s.full=true;s.motion=decodeMotion(body);
    const auto keys=body[9];
    if(keys&4)s.buttons|=2;
    if(pid==0x0df2) {
        if(keys&0x10)s.buttons|=4;
        if(keys&0x20)s.buttons|=16;
        if(keys&0x40)s.buttons|=8;
        if(keys&0x80)s.buttons|=32;
    }
    const auto contact=[](const unsigned char* d,Surface::Contact& out) {
        if(d[0]&0x80)return true; // UP can carry stale coordinates
        const int x=d[1] | ((d[2]&0x0f)<<8);
        const int y=(d[2]>>4) | (d[3]<<4);
        if(x>=1920 || y>=1080)return false;
        out={true,static_cast<short>((x*65534+959)/1919-32767),
                  static_cast<short>(32767-(y*65534+539)/1079)};
        return true;
    };
    const auto* a=body+32;
    const auto* b=body+36;
    if(!contact(a,s.first) || !contact(b,s.second) ||
       (s.first.down && s.second.down && a[0]==b[0])) {
        s.first={};s.second={};return s;
    }
    s.validContacts=true;
    s.click=(keys&2)!=0;
    return s;
}

// Host transaction lock. A gesture already in progress on target creation,
// ownership change or return from YMCC must lift before reaching a game.
// A button is independent of the other keys and of the touch surface.
struct SurfaceGate {
    std::uint64_t epoch{},revision{};
    unsigned blocked{};
    bool lift{},shortForm{},clickOnly{};
    void reset(){*this={};}
    template<class Pads>
    void merge(const Surface& s,std::uint64_t target,std::uint64_t source,bool live,
               Pads& pads,unsigned& buttons) {
        clickOnly=false;
        // A DualSense ID 1 short report can prove the physical switch,
        // never a contact, motion, or a paddle. DS4 has no such grant.
        if(!live || !target || !source || (!s.full && !s.triggers.known)) { reset();return; }
        const bool isShort=!s.full;
        if(epoch!=target || revision!=source || shortForm!=isShort) {
            epoch=target;revision=source;shortForm=isShort;
            blocked=s.buttons;lift=true;
        }
        if(s.full) {
            blocked&=s.buttons;
            buttons|=s.buttons & ~blocked;
        }
        // Treat the on-screen surface as one provider, never splice fingers
        // or move the physical click onto a virtual screen contact.
        if((s.full && !s.validContacts) || pads.present || pads.left.down || pads.right.down) {
            lift=true;return;
        }
        if(!s.touching() && !s.click)lift=false;
        if(lift)return;
        if(!s.full || !s.touching()) {
            clickOnly=s.click && !s.touching();
            return;
        }
        pads.present=true;
        if(s.first.down)pads.left={true,s.click,s.first.x,s.first.y,0};
        if(s.second.down)pads.right={true,s.click && !s.first.down,s.second.x,s.second.y,0};
    }
};
}

