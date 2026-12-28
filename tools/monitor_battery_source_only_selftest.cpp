// Run the real WindowsBattery reader against owned, deterministic Windows API ports.
#include <windows.h>
#include <setupapi.h>
#include <winioctl.h>
#include <batclass.h>
#include <array>
#include <cstdio>
#include <cstdlib>

namespace fixture {
struct Pack { bool absolute; BATTERY_STATUS status; };
std::array<Pack,2> packs{};
ULONG design[2]={50000,75000};
unsigned statusQueries=0, closes=0;
int failSlot=-1;
unsigned packCount=2;
BATTERY_WAIT_STATUS lastCondition{};
unsigned conditionalReads=0;
HANDLE handle(unsigned slot){return reinterpret_cast<HANDLE>(static_cast<ULONG_PTR>(slot+1));}
HDEVINFO discover(const GUID*,PCWSTR,HWND,DWORD){return handle(2);}
BOOL enumerate(HDEVINFO,PSP_DEVINFO_DATA,const GUID*,DWORD i,PSP_DEVICE_INTERFACE_DATA out){
    if(i>=packCount){SetLastError(ERROR_NO_MORE_ITEMS);return FALSE;}
    out->Reserved=i;return TRUE;
}
BOOL detail(HDEVINFO,PSP_DEVICE_INTERFACE_DATA item,PSP_DEVICE_INTERFACE_DETAIL_DATA_W out,DWORD,DWORD* bytes,PSP_DEVINFO_DATA){
    if(bytes)*bytes=sizeof(SP_DEVICE_INTERFACE_DETAIL_DATA_W)+16;
    if(!out)return FALSE;
    out->DevicePath[0]=static_cast<wchar_t>(L'0'+item->Reserved);out->DevicePath[1]=0;return TRUE;
}
HANDLE open(PCWSTR path,DWORD,DWORD,LPSECURITY_ATTRIBUTES,DWORD,DWORD,HANDLE){return handle(unsigned(*path-L'0'));}
BOOL destroyInfo(HDEVINFO){return TRUE;}
BOOL close(HANDLE){++closes;return TRUE;}
BOOL ioctl(HANDLE h,DWORD code,LPVOID in,DWORD,LPVOID out,DWORD bytes,LPDWORD written,LPOVERLAPPED){
    const auto i=reinterpret_cast<ULONG_PTR>(h)-1;
    if(i>=packs.size())std::abort();
    const auto& pack=packs[i];
    switch(code){
        case IOCTL_BATTERY_QUERY_TAG: *static_cast<ULONG*>(out)=static_cast<ULONG>(i)+1;break;
        case IOCTL_BATTERY_QUERY_INFORMATION: {
            auto* info=static_cast<BATTERY_INFORMATION*>(out);
            info->Capabilities=BATTERY_SYSTEM_BATTERY|(pack.absolute?0:BATTERY_CAPACITY_RELATIVE);
            info->DesignedCapacity=design[i]; info->FullChargedCapacity=40000;break;
        }
        case IOCTL_BATTERY_QUERY_STATUS:
            if(static_cast<BATTERY_WAIT_STATUS*>(in)->BatteryTag!=i+1)std::abort();
            if(static_cast<BATTERY_WAIT_STATUS*>(in)->Timeout){
                lastCondition=*static_cast<BATTERY_WAIT_STATUS*>(in);
                ++conditionalReads;
            }
            ++statusQueries;if(static_cast<int>(i)==failSlot)return FALSE;
            *static_cast<BATTERY_STATUS*>(out)=pack.status;break;
        default:std::abort();
    }
    *written=bytes;return TRUE;
}
}
#define SetupDiGetClassDevsW fixture::discover
#define SetupDiEnumDeviceInterfaces fixture::enumerate
#define SetupDiGetDeviceInterfaceDetailW fixture::detail
#define SetupDiDestroyDeviceInfoList fixture::destroyInfo
#define CreateFileW fixture::open
#define CloseHandle fixture::close
#define DeviceIoControl fixture::ioctl
#include "../native/monitor_battery_windows.h"

int main(){
    using namespace ymcc::monitorbattery;
    using namespace fixture;
    unsigned checks=0;
    const auto check=[&](bool ok,const char* name){
        std::printf("%s %s\n",ok?"PASS":"FAIL",name);
        if(!ok)std::exit(1);
        ++checks;
    };
    packs[0].absolute=packs[1].absolute=true;
    const auto health=WindowsBattery::readHealth();
    check(health.fullMwh==80000 && health.designMwh==125000,"aggregate absolute capacities");
    check(health.percent==64 && closes==2 && !statusQueries,"weighted manual health and release");
    design[1]=0;
    check(WindowsBattery::readHealth().percent==-1 && closes==4,"no partial result");
    design[1]=BATTERY_UNKNOWN_CAPACITY;
    check(WindowsBattery::readHealth().percent==-1 && closes==6,"unknown design");
    design[1]=25000;
    check(WindowsBattery::readHealth().percent==100,"cap overdesign");
    packs[1].absolute=false;
    check(WindowsBattery::readHealth().percent==-1 && closes==10,"incompatible units");
    WindowsBattery source,full;
    const auto status=[](ULONG flags,LONG rate){return BATTERY_STATUS{flags,24000,12000,rate};};
    const auto compare=[&](int expected,const char* name){
        const auto queries=statusQueries;
        const auto actual=source.sampleSource(1000+checks*1000ULL);
        (void)full.sample(1000+checks*1000ULL,false,false);
        check(actual==expected&&full.sourceAc()==expected&&statusQueries==queries+4,name);
    };
    packs={Pack{true,status(0,-8000)},Pack{true,status(BATTERY_POWER_ON_LINE,-1000)}};
    compare(1,"online pack wins even when another pack is discharging");
    packs[1].status=status(0,-4000);
    compare(0,"complete DC proof matches full mode");
    packs[1].status=status(0,4000);
    compare(-1,"opposite accepted rates cannot prove DC");
    packs[0].status=status(0,-250001);packs[1].status=status(0,BATTERY_UNKNOWN_RATE);
    compare(-1,"out-of-bounds and unavailable rates cannot prove DC");
    packs[0].status=status(BATTERY_DISCHARGING,-250000);
    compare(0,"boundary rate and hardware discharge remain admissible");
    packs[1].status=status(BATTERY_CHARGING,0);
    compare(-1,"no-online charging contradicts DC");
    packs={Pack{true,status(0,-8000)},Pack{true,status(0,-4000)}};
    const auto measured=source.sample(8000,false,false);
    check(measured.valid&&measured.watts==-12&&source.remaining(60).valid,"full mode still exposes measured watts and energy");
    check(source.sampleSource(9000)==0&&!source.remaining(60).valid,"source-only retires dashboard energy without losing DC");
    check(source.sample(10000,false,false).watts==-12&&source.remaining(60).valid,"return to dashboard uses the first new measured sample");
    failSlot=1;const auto count=closes;
    check(source.sampleSource(11000)==-1&&closes==count+2&&!source.remaining(60).valid,
        "late pack failure retires the entire batch and closes cached handles");
    failSlot=-1;packs={Pack{false,status(0,-8000)},Pack{true,status(0,0)}};
    WindowsBattery relative;
    check(relative.sampleSource(1000)==-1,"relative rate never proves DC");
    packs[0].status=status(BATTERY_DISCHARGING,0);
    check(relative.sampleSource(2000)==0,"relative pack hardware discharge still proves DC");
    check(!relative.dischargeCounters().tag,"multi-pack cannot supply an entry counter");
    packCount=1;
    WindowsBattery one;
    packs[0]={true,status(BATTERY_DISCHARGING,-4000)};
    const auto originalQueries=statusQueries;
    one.sample(12000,true,false);
    const auto counters=one.dischargeCounters();
    check(counters.tag==1&&counters.full==40000&&counters.remaining==24000&&statusQueries==originalQueries+1,
        "absolute counters use the same single IOCTL");
    one.sampleSource(13000);
    check(!one.dischargeCounters().tag,"source-only never retains entry capacity");
    for(const ULONG flags:{ULONG(BATTERY_DISCHARGING|BATTERY_CRITICAL),ULONG(BATTERY_POWER_ON_LINE|BATTERY_DISCHARGING),ULONG(0)}){
        packs[0].status=status(flags,-5000);
        one.sample(14000,true,false);
        check(!one.dischargeCounters().tag,"ambiguous or critical pack");
    }
    for(const ULONG units:{ULONG(0),ULONG(40001),ULONG(BATTERY_UNKNOWN_CAPACITY)}){
        packs[0].status=status(BATTERY_DISCHARGING,-4000);packs[0].status.Capacity=units;
        one.sample(15000,true,false);
        check(!one.dischargeCounters().tag,"no estimate or overfull counter");
    }
    packs[0].status=status(BATTERY_DISCHARGING,1000);
    one.sample(16000,true,false);
    check(!one.dischargeCounters().tag,"conflicting positive power");
    packs[0].status=status(BATTERY_DISCHARGING,-4000);
    one.sample(17000,true,false);one.stop();
    check(!one.dischargeCounters().tag,"stop drops entry counter");
    packs[0].absolute=false;
    one.sample(19000,true,false);
    check(!one.dischargeCounters().tag,"relative single battery");
    std::printf("Source-only battery sampling: %u checks passed\n",checks);
    return 0;
}
