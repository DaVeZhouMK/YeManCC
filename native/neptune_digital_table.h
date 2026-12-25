#pragma once
// Digital table observed twice on JUPITER with Steam holding only Xbox.
// Exact match only: never replace a personal map or load/reset all settings.
// Report 0; 82 reads, 81 clears transient mappings, 85 restores digital defaults.
// The firmware watchdog is left enabled. No changes to IMU or trackpads.
namespace neptuneDigital {
enum class Table {Unknown,Default,Empty};
inline Table classify(const BYTE (&b)[65]) noexcept {
    constexpr BYTE original[]={0,130,61,6,1,0,4,0,0,0,0,0,1,1,2,0,0,0,0,0,0,0,1,2,0,64,0,0,0,0,0,0,0,41,0,16,0,0,0,0,0,0,0,43,0,1,0,0,0,0,0,0,0,82,0,2,0,0,0,0,0,0,0,79};
    static_assert(sizeof(original)==64);
    if(b[0]==0 && b[1]==0x82 && b[2]==1 && b[3]==255)return Table::Empty;
    return std::memcmp(b,original,sizeof(original))==0?Table::Default:Table::Unknown;
}
struct Duty {
    bool ours=false;      // only we removed a proven default table
    bool renewing=false;  // Steam may already have supplied an empty table
    template<class Read,class Send,class Current>
    bool update(bool release,Read read,Send send,Current current,bool handoff=false) {
        if((release&&!renewing)||!current())return false;
        const auto table=read();
        if(table==Table::Unknown||!current())return false;
        if(release){
            if(ours && table==Table::Empty && (!send(0x85)||read()!=Table::Default))return false;
            ours=renewing=false;return true;
        }
        // K: the first read after the owned cycle is already empty.
        // Renew that state before the firmware watchdog re-enables keys;
        // it is not authority to write defaults on Steam's behalf on OFF.
        if(table==Table::Empty&&!renewing&&!handoff)return false;
        if(!send(0x81))return false;
        if(table==Table::Default)ours=true;
        renewing=true; // retire the duty even if this readback is interrupted
        return read()==Table::Empty;
    }
};
}
