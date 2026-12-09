// Extract the actual inventory loop; the SetupAPI and capability ports are inert.
#include <algorithm>
#include <cctype>
#include <cstddef>
#include <iostream>
#include <string>
#include <vector>

using DWORD=unsigned long;
using BYTE=unsigned char;
using HDEVINFO=int;
constexpr HDEVINFO INVALID_HANDLE_VALUE=-1;
constexpr DWORD ERROR_NO_MORE_ITEMS=259, DIGCF_PRESENT=2, DIGCF_DEVICEINTERFACE=16;
constexpr int kYeManGuidDeviceInterfaceHid=0;
struct SP_DEVICE_INTERFACE_DATA { DWORD cbSize, index; };
struct SP_DEVICE_INTERFACE_DETAIL_DATA_W { DWORD cbSize; wchar_t DevicePath[4]; };
struct SP_DEVINFO_DATA { DWORD cbSize, DevInst; };
struct HidHideInterfaceRecord { std::string instanceId, baseContainerDeviceInstanceId; };
struct Row { std::string before, after, root; const char* fault=""; };
static std::vector<Row> rows;
static std::string failure;
static unsigned probes=0, destroys=0, errorReads=0;
static DWORD lastError;
static std::string ascii_lower(std::string s){
    for(auto& c:s)c=static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return s;
}
static std::string trim_ascii(const std::string& s){return s;}
static bool hidHideIsVirtualIdentity(const std::string& s,const std::string&){return s.starts_with("VIRTUAL");}
static HDEVINFO SetupDiGetClassDevsW(const int*,const void*,const void*,DWORD){return failure=="class"?-1:1;}
static bool SetupDiEnumDeviceInterfaces(HDEVINFO,const void*,const int*,DWORD index,SP_DEVICE_INTERFACE_DATA* info){
    if(index>=rows.size()){lastError=failure=="terminal"?5:ERROR_NO_MORE_ITEMS;return false;}
    info->index=index;return true;
}
static DWORD GetLastError(){++errorReads;return lastError;}
static bool SetupDiGetDeviceInterfaceDetailW(HDEVINFO,SP_DEVICE_INTERFACE_DATA* info,
        SP_DEVICE_INTERFACE_DETAIL_DATA_W* detail,DWORD,DWORD* size,SP_DEVINFO_DATA* data){
    const std::string fault=rows.at(info->index).fault;
    if(!detail){*size=fault=="size"?0:sizeof(*detail);return false;}
    if(fault=="detail")return false;
    detail->DevicePath[0]=L'\0';data->DevInst=info->index;return true;
}
static std::string hidHideDeviceInstanceId(HDEVINFO,SP_DEVINFO_DATA& data){return rows.at(data.DevInst).before;}
static std::string hidHideNearestBaseInstance(DWORD node,const std::string&){return rows.at(node).root;}
static bool hidHideProbeInterfaceCaps(const wchar_t*,HDEVINFO,SP_DEVINFO_DATA& data,HidHideInterfaceRecord& row){
    ++probes;const auto& device=rows.at(data.DevInst);
    if(std::string(device.fault)=="probe")return false;
    row.instanceId=device.after;return true;
}
static bool SetupDiDestroyDeviceInfoList(HDEVINFO){++destroys;return true;}
/* @inventory@ */

int main(){
    unsigned checks=0;std::vector<std::string> failures;
    const auto check=[&](const std::string& name,bool passed){++checks;if(!passed)failures.push_back(name);};
    const auto scenario=[&](const std::string& name,std::vector<Row> interfaces,const char* wantedStage,
            bool completeWanted,size_t recordsWanted,unsigned probesWanted,const std::string& injected=""){
        rows=std::move(interfaces);failure=injected;probes=destroys=errorReads=0;
        bool complete=false;
#ifdef INVENTORY_BASELINE
        (void)wantedStage;
        const auto records=hidHideBuildSourceInterfaceInventory("ROOT","PAD",&complete);
#else
        const char* stage="stale";
        const auto records=hidHideBuildSourceInterfaceInventory("ROOT","PAD",&complete,&stage);
        check(name+"/stage",(!wantedStage && !stage)||(wantedStage && stage && std::string(stage)==wantedStage));
#endif
        check(name+"/guarded",complete==completeWanted && records.size()==recordsWanted &&
              (records.empty()||ascii_lower(records.front().instanceId)=="pad"));
        check(name+"/probes",probes==probesWanted);
        check(name+"/release",destroys==unsigned(injected!="class"));
        const auto previousErrorReads=errorReads;
        const auto legacy=hidHideBuildSourceInterfaceInventory("ROOT","PAD");
        check(name+"/legacy",legacy.size()==recordsWanted&&(legacy.empty()||ascii_lower(legacy.front().instanceId)=="pad"));
        check(name+"/no-added-error-read",errorReads==previousErrorReads);
    };
    const Row pad{"PAD","pad","ROOT"};
    scenario("stable",{pad,{"OTHER","OTHER","OTHER-ROOT","probe"},{"VIRTUAL","VIRTUAL","ROOT","probe"}},nullptr,true,1,1);
    scenario("changed-instance",{{"PAD","FOREIGN","ROOT"}},"hid-instance-changed-during-probe",false,0,1);
    scenario("same-instance-twice",{pad,pad},"hid-duplicate-instance",false,1,2);
    scenario("scoped-probe",{{"PAD","PAD","ROOT","probe"}},"hid-scoped-interface-probe-failed",false,0,1);
    scenario("detail-size",{pad,{"OTHER","OTHER","OTHER-ROOT","size"}},"hid-interface-detail-size-unavailable",false,1,1);
    scenario("detail-read",{{"PAD","PAD","ROOT","detail"}},"hid-interface-detail-read-failed",false,0,0);
    scenario("instance-read",{{"","","ROOT"}},"hid-instance-read-failed",false,0,0);
    scenario("terminal",{pad},"hid-enumeration-interrupted",false,1,1,"terminal");
    scenario("class",{},"hid-class-enumeration-unavailable",false,0,0,"class");
    scenario("first-failure",{{"OTHER","OTHER","OTHER-ROOT","size"},{"PAD","PAD","ROOT","probe"}},
             "hid-interface-detail-size-unavailable",false,0,1);
    std::cout<<"{\"checks\":"<<checks<<",\"failures\":[";
    for(size_t i=0;i<failures.size();++i){if(i)std::cout<<',';std::cout<<'"'<<failures[i]<<'"';}
    std::cout<<"]}\n";
    return failures.empty()?0:1;
}
