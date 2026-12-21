#pragma once
#include <windows.h>
#ifndef IOCTL_STORAGE_QUERY_PROPERTY
#include <winioctl.h>
#endif
#include <nvme.h>
#include <cfgmgr32.h>
#include <vector>
#include <mutex>
#include <algorithm>
#pragma comment(lib,"cfgmgr32.lib")
#include <cstddef>
#include <cstring>
#include <string>

namespace ymcc::diskstats {
struct Reading { std::string reads, writes, hours, readUnits, writeUnits; };

// NVMe SMART counters are unsigned 128-bit little-endian. Preserve every digit through JSON.
inline std::string decimal(const UCHAR (&bytes)[16]) {
    std::string digits="0";
    for(int i=15;i>=0;--i){
        unsigned carry=bytes[i];
        for(auto& digit:digits){
            carry+=256u*(digit-'0');
            digit=char('0'+carry%10);carry/=10;
        }
        while(carry){digits+=char('0'+carry%10);carry/=10;}
    }
    return std::string(digits.rbegin(),digits.rend());
}
inline Reading decode(const BYTE* data,DWORD size) {
    constexpr auto base=offsetof(STORAGE_PROTOCOL_DATA_DESCRIPTOR,ProtocolSpecificData);
    STORAGE_PROTOCOL_DATA_DESCRIPTOR descriptor{};
    if(!data||size<sizeof descriptor)return {};
    std::memcpy(&descriptor,data,sizeof descriptor);
    const auto& p=descriptor.ProtocolSpecificData;
    if(descriptor.Version!=sizeof descriptor||descriptor.Size!=sizeof descriptor||
       p.ProtocolType!=ProtocolTypeNvme||p.DataType!=NVMeDataTypeLogPage||
       p.ProtocolDataOffset<sizeof p||p.ProtocolDataOffset>size-base||
       p.ProtocolDataLength<sizeof(NVME_HEALTH_INFO_LOG)||p.ProtocolDataLength>size-base-p.ProtocolDataOffset)return {};
    NVME_HEALTH_INFO_LOG log{};
    std::memcpy(&log,data+base+p.ProtocolDataOffset,sizeof log);
    return {decimal(log.HostReadCommands),decimal(log.HostWrittenCommands),decimal(log.PowerOnHours),
            decimal(log.DataUnitRead),decimal(log.DataUnitWritten)};
}
inline Reading readHealth(HANDLE disk) {
    struct Query {
        STORAGE_PROPERTY_ID property;
        STORAGE_QUERY_TYPE type;
        STORAGE_PROTOCOL_SPECIFIC_DATA protocol;
        NVME_HEALTH_INFO_LOG log;
    } query{};
    static_assert(offsetof(Query,protocol)==offsetof(STORAGE_PROPERTY_QUERY,AdditionalParameters));
    query.property=StorageDeviceProtocolSpecificProperty;
    query.type=PropertyStandardQuery;
    query.protocol.ProtocolType=ProtocolTypeNvme;
    query.protocol.DataType=NVMeDataTypeLogPage;
    query.protocol.ProtocolDataRequestValue=NVME_LOG_PAGE_HEALTH_INFO;
    query.protocol.ProtocolDataOffset=sizeof query.protocol;
    query.protocol.ProtocolDataLength=sizeof query.log;
    DWORD received=0;
    BYTE output[sizeof query]{};
    const BOOL ok=DeviceIoControl(disk,IOCTL_STORAGE_QUERY_PROPERTY,&query,sizeof query,output,sizeof output,&received,nullptr);
    return ok&&received<=sizeof output?decode(output,received):Reading{};
}

struct Handle {
    HANDLE h;
    explicit Handle(const std::wstring& path):h(CreateFileW(path.c_str(),0,FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,0,nullptr)){}
    Handle(const Handle&)=delete;
    ~Handle(){if(h!=INVALID_HANDLE_VALUE)CloseHandle(h);}
};
struct Device {
    std::wstring path;
    DWORD number;
    std::string model, serial, label, token;
    STORAGE_BUS_TYPE bus;
};
inline bool identify(HANDLE disk,Device& device){
    STORAGE_DEVICE_NUMBER number{};
    DWORD bytes=0;
    if(disk==INVALID_HANDLE_VALUE||!DeviceIoControl(disk,IOCTL_STORAGE_GET_DEVICE_NUMBER,nullptr,0,&number,sizeof number,&bytes,nullptr)||
        bytes<sizeof number||number.DeviceType!=FILE_DEVICE_DISK||number.DeviceNumber==MAXDWORD)return false;
    device.number=number.DeviceNumber;
    STORAGE_PROPERTY_QUERY query{};
    query.PropertyId=StorageDeviceProperty;
    BYTE buffer[4096]{};
    STORAGE_DEVICE_DESCRIPTOR descriptor{};
    if(!DeviceIoControl(disk,IOCTL_STORAGE_QUERY_PROPERTY,&query,sizeof query,buffer,sizeof buffer,&bytes,nullptr)||
       bytes<sizeof descriptor||bytes>sizeof buffer)return false;
    std::memcpy(&descriptor,buffer,sizeof descriptor);
    const auto field=[&](DWORD offset){
        std::string result;
        if(!offset||offset>=bytes)return result;
        for(;offset<bytes&&buffer[offset]&&result.size()<96;++offset)
            if(buffer[offset]>=32&&buffer[offset]<127)result+=char(buffer[offset]);
        while(!result.empty()&&result.back()==' ')result.pop_back();
        return result;
    };
    device.model=field(descriptor.ProductIdOffset);
    device.serial=field(descriptor.SerialNumberOffset);
    device.bus=descriptor.BusType;
    return true;
}
inline std::string busLabel(STORAGE_BUS_TYPE bus){
    switch(bus){
    case BusTypeNvme:return "NVMe";
    case BusTypeSd:return "SD/TF";
    case BusTypeMmc:return "MMC";
    case BusTypeUsb:return "USB";
    case BusTypeSata:case BusTypeAta:return "SATA";
    default:return "Disk";
    }
}
inline std::mutex selectionLock;
inline std::vector<Device> choices;
// Reject concurrent requests, including retries while a timed-out driver call drains.
inline std::mutex operationLock;
inline unsigned long long revision=0;
// A list click only reads device descriptors. Never accept paths supplied by the renderer.
inline std::vector<Device> listDevices(const auto& current){
    std::unique_lock busy(operationLock,std::try_to_lock);
    if(!busy)return {};
    std::vector<Device> previous;
    {
        std::lock_guard lock(selectionLock);
        previous.swap(choices);
    }
    GUID diskClass=GUID_DEVINTERFACE_DISK;
    ULONG length=0;
    if(!current()||CM_Get_Device_Interface_List_SizeW(&length,&diskClass,nullptr,CM_GET_DEVICE_INTERFACE_LIST_PRESENT)!=CR_SUCCESS||
       length<2||length>1048576)return {};
    std::vector<wchar_t> names(length+1);
    if(!current()||CM_Get_Device_Interface_ListW(&diskClass,nullptr,names.data(),length,CM_GET_DEVICE_INTERFACE_LIST_PRESENT)!=CR_SUCCESS)return {};
    std::vector<Device> found;
    for(auto ptr=names.data();ptr<names.data()+length&&*ptr;ptr+=wcslen(ptr)+1){
        if(!current())return {};
        Device item{};
        item.path=ptr;
        Handle drive(item.path);
        if(!identify(drive.h,item))continue;
        if(std::any_of(found.begin(),found.end(),[&](const Device& d){return d.number==item.number;}))continue;
        item.label="#"+std::to_string(item.number)+"  "+busLabel(item.bus)+"  "+item.model;
        found.push_back(std::move(item));
    }
    std::sort(found.begin(),found.end(),[](const Device& a,const Device& b){return a.number<b.number;});
    if(!current())return {};
    std::lock_guard lock(selectionLock);
    ++revision;
    // Preserve the selection only while the same device occupies the same slot.
    for(auto& item:found){
        const auto old=std::find_if(previous.begin(),previous.end(),[&](const Device& d){
            return d.number==item.number&&d.path==item.path&&d.bus==item.bus&&
                   d.model==item.model&&d.serial==item.serial;
        });
        item.token=old==previous.end()?std::to_string(revision)+"-"+std::to_string(item.number):old->token;
    }
    choices=found;
    return found;
}
inline Reading readSelected(const std::string& token,const auto& current){
    std::unique_lock busy(operationLock,std::try_to_lock);
    if(!busy||token.empty()||token.size()>32)return {};
    Device selected{};
    {
        std::lock_guard lock(selectionLock);
        auto i=std::find_if(choices.begin(),choices.end(),[&](const Device& d){return d.token==token;});
        if(i==choices.end())return {};
        selected=*i;
    }
    if(!current())return {};
    Handle drive(selected.path);
    Device actual{};
    if(!identify(drive.h,actual)||actual.number!=selected.number||actual.model!=selected.model||
       actual.serial!=selected.serial||actual.bus!=selected.bus||!current())return {};
    const auto result=readHealth(drive.h);
    if(result.reads.empty()||!current())return {};
    Device after{};
    if(!identify(drive.h,after)||after.number!=selected.number||after.model!=selected.model||
       after.serial!=selected.serial||after.bus!=selected.bus||!current())return {};
    return result;
}
}
