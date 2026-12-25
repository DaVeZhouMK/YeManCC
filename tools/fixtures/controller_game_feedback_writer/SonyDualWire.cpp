#include <windows.h>
#include <cfgmgr32.h>
#include <xinput.h>
#include <array>
#include <algorithm>
#include <iostream>
#include <string>
#include <json.hpp>
using json=nlohmann::json;
// No PnP calls. The production decoder/encoder only needs the declarations.
std::string W2U(const wchar_t*);
std::string hidHideUpper(std::string);
#include "../../../native/sony_dual_effects.h"

int main() {
    namespace sd=ymcc::sonydual;
    using L=sd::Link;
    unsigned checks=0;
    auto check=[&](bool ok,const char* key) {
        ++checks;
        if(!ok){std::cerr<<"FAIL "<<key<<'\n';std::exit(1);}
    };
    std::string line;
    json reply;
    bool input=false;
    while(std::getline(std::cin,line)) {
        if(line.starts_with("ACK="))reply=json::parse(line.substr(4));
        if(!line.starts_with("USB="))continue;
        check(line.size()==132,"USB bytes");
        BYTE data[64]{};
        for(unsigned i=0;i<64;++i)data[i]=static_cast<BYTE>(std::stoul(line.substr(4+2*i,2),nullptr,16));
        XINPUT_GAMEPAD pad{};
        input=sd::decode(0x0df2,L::usb,data,64,pad) && pad.wButtons==0x1729 &&
              pad.bLeftTrigger==200 && pad.sThumbLX==32767 && pad.sThumbLY==32767;
    }
    check(input,"Host Edge input round trip");
    sd::Effects e{};
    check(sd::readEffects(reply,1,41,1,e) && e.revision==2 && e.mask==12,"accepted binding");
    check(!sd::readEffects(reply,1,41,2,e) && !sd::readEffects(reply,2,41,0,e) &&
          !sd::readEffects(reply,1,42,0,e),"duplicate and stale ACK");
    for(auto value:{json("AB"),json(true),json(std::string(44,'G')),json(std::string(45,'F'))}) {
        auto copy=reply;copy["sonyDualEffects"]["effects"]=value;
        check(!sd::readEffects(copy,1,41,0,e),"bad effect payload");
    }
    for(unsigned mask:{0u,1u,4u,8u,13u,268u}) {
        auto copy=reply;copy["sonyDualEffects"]["mask"]=mask;
        check(!sd::readEffects(copy,1,41,0,e),"invalid mask or extraneous side");
    }
    auto hex=[](const sd::Output& r){
        constexpr char digits[]="0123456789ABCDEF";
        for(unsigned i=0;i<r.size;++i)std::cout<<digits[r.bytes[i]>>4]<<digits[r.bytes[i]&15];
        std::cout<<'\n';
    };
    for(unsigned pid:{0x0ce6u,0x0df2u}) {
        const auto arm=sd::bluetoothRequest(pid,78,17);
        check(arm.size==78 && arm.bytes[0]==0x31 && arm.bytes[1]==16 && arm.bytes[2]==16 &&
            std::all_of(arm.bytes.begin()+3,arm.bytes.begin()+74,[](BYTE b){return !b;}),
            "Bluetooth mode request never sets feature flags");
        std::cout<<"ARM=";hex(arm);
        const auto r=sd::encodeEffects(pid,L::bluetooth,78,17,e);
        check(r.size==78 && r.bytes[0]==49 && r.bytes[1]==16 && r.bytes[2]==16 &&
            r.bytes[3]==12 && r.bytes[13]==0x21 && r.bytes[24]==0x22,"Bluetooth fields");
        std::cout<<"BT=";hex(r);
        const auto stop=sd::encodeEffects(pid,L::bluetooth,78,18,sd::releaseEffects());
        check(stop.bytes[13]==5 && stop.bytes[24]==5,"explicit release");
        std::cout<<"STOP=";hex(stop);
        const auto u=sd::encodeEffects(pid,L::usb,48,0,e);
        check(u.size==48 && u.bytes[0]==2 && u.bytes[1]==12 && u.bytes[11]==0x21 && u.bytes[22]==0x22,"USB fields");
    }
    for(const auto n:{0u,10u,48u,63u,64u,77u,79u,547u})
        check(!sd::bluetoothRequest(0x0ce6,n,1).size,"Bluetooth request exact length");
    for(const auto pid:{0x05c4u,0x09ccu,0x028eu,0x0000u,0x0ce7u})
        check(!sd::bluetoothRequest(pid,78,1).size,"Bluetooth request DualSense only");
    check(!sd::encodeEffects(0x05c4,L::bluetooth,78,0,e).size &&
          !sd::encodeEffects(0x09cc,L::usb,48,0,e).size &&
          !sd::encodeEffects(0x0ce6,L::none,78,0,e).size &&
          !sd::encodeEffects(0x0df2,L::bluetooth,48,0,e).size,"DS4 and mismatches");
    std::cout<<"PASS "<<checks<<" hardware=false\n";
}
