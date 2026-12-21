#define NOMINMAX
#include <windows.h>
#include <Xinput.h>
#include <array>
#include <atomic>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>
#include <iostream>
#include <stdexcept>
#include <utility>
#include <type_traits>
#include "../deps/json/json.hpp"
#include "../native/xinput_identity_refresh_policy.h"
#include "../native/controller_isolation_hid_reader.h"
#include "../native/controller_hid_source_lane.h"
#include "../native/controller_hid_source.h"
#include "../native/presentation_power_scope.h"
#if defined(YMCC_ISOLATION_HID_OBSERVE_INCLUDE)
#include "../native/sleep_power_dispatch.h"
#include "../native/sleep_power_state.h"
#include "../native/virtual_recovery_intent.h"
#endif
using json=nlohmann::json;
static std::atomic<bool> g_exitRequested{false};
enum class PowerLifecycle{Ready,Suspended};
static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
static bool g_padConnected=true,g_xinputPhysicalSourceLocked=false;
static DWORD g_xinputPrimarySlot=0,g_xinputConnectedMask=1,g_xinputVirtualEndpointMask=0,g_xinputSlotUnknownMask=0,g_xinputPhysicalSourceMask=1;
static std::atomic<DWORD> g_xinputSlotReprobeMask{0};
static std::atomic<std::uint64_t> g_xinputTopologyEpoch{2},g_xinputSlotIdentityEpoch{3};
static std::uint64_t power=1;
static std::uint64_t currentPowerGeneration(){return power;}
static std::array<unsigned,4> g_xinputSlotIdentityResolvedEpoch{3,0,0,0};
static std::array<std::shared_ptr<const std::string>,4> g_axisCalibrationXinputKeys;
static std::array<ymcc::input::identityRefresh::Slot,4> g_xinputFeedbackIdentity;
struct Snapshot {std::string inputSource="xinput";bool readContextStable=true;
    std::uint64_t readPowerGeneration=1,readTopologyGeneration=2,readIdentityGeneration=3,commonHidReportSequence=0;XINPUT_GAMEPAD pad{};
    ymcc::sleeppower::SharedPowerV1 sharedPower;};
static Snapshot g_inputCaptureGamepadSnapshot;
static ymcc::sleeppower::SharedPowerV1 backgroundUiPower=[] {
    ymcc::sleeppower::SharedPowerV1 value;
    value.generation=1;value.flags=ymcc::sleeppower::kKnown;value.publicationRevision=1;
    g_inputCaptureGamepadSnapshot.sharedPower=value;
    return value;
}();
[[maybe_unused]] static int __cdecl readSharedSystemPower(ymcc::sleeppower::SharedPowerV1* out,std::uint32_t) {
    *out=backgroundUiPower;return 1;
}
static XINPUT_GAMEPAD g_curPad{};static WORD g_curW=0;
static std::atomic<bool> g_inputReleaseRequired{false};
static bool g_gamepadAxisNeutralAdmissionRequired=false;
static std::mutex g_gamepadReadMx;
static bool enabled=true,fse=true,fseKnown=true;
static unsigned overlaySettingsReads=0,platformReads=0;
static ULONGLONG backgroundUiTick=10000;
static ULONGLONG backgroundUiTestTick(){return backgroundUiTick;}
static LONG backgroundUiMessageTick=0;
static LONG backgroundUiTestMessageTime(){return backgroundUiMessageTick;}
static const char* overlaySettingsCostFile=nullptr;
static bool gameOverlayEnabled(){
    ++overlaySettingsReads;
    if(overlaySettingsCostFile){
        static std::vector<char> bytes(4*1024*1024);
        HANDLE file=CreateFileA(overlaySettingsCostFile,GENERIC_READ,
            FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
        if(file==INVALID_HANDLE_VALUE)throw std::runtime_error("cost fixture open failed");
        LARGE_INTEGER size{};DWORD read=0;
        const bool ok=GetFileSizeEx(file,&size)&&size.QuadPart>0&&size.QuadPart<=static_cast<LONGLONG>(bytes.size())&&
            ReadFile(file,bytes.data(),static_cast<DWORD>(size.QuadPart),&read,nullptr)&&read==size.QuadPart;
        const bool closed=CloseHandle(file)!=FALSE;
        if(!ok||!closed)throw std::runtime_error("cost fixture read or close failed");
    }
    return enabled;
}
struct Carrier {bool shown=false;bool active()const{return shown;}};
static Carrier g_gameOverlay;
#include <optional>
namespace ymcc::bootmode {
static std::optional<bool> readInputActive(){++platformReads;if(!fseKnown)return {};return fse;}
}
static std::wstring U2W(const std::string& s){return {s.begin(),s.end()};}
static std::string W2U(const std::wstring& s){std::string out;for(wchar_t c:s)out.push_back(static_cast<char>(c));return out;}
static std::vector<json> logs;
static void appendNativeLifecycleLog(const char* event,const json& j){logs.push_back({{"event",event},{"data",j}});}
static XINPUT_GAMEPAD inputCanonicalizeGamepad(XINPUT_GAMEPAD p){return p;}
static unsigned evaluations=0;
static void gamepadEval(){++evaluations;}
#include <initguid.h>
#include <devpkey.h>
#define GetTickCount64 backgroundUiTestTick
#define GetMessageTime backgroundUiTestMessageTime
#include "../native/background_controller_ui_runtime.h"
#undef GetMessageTime
#undef GetTickCount64
#pragma comment(lib,"user32.lib")
#pragma comment(lib,"hid.lib")
#pragma comment(lib,"cfgmgr32.lib")
static unsigned checks=0;
static void check(bool value,const char* text){++checks;if(!value)throw std::runtime_error(text);}
static json backgroundUiCost(const char* file){
    using namespace ymccBackgroundUi;
    constexpr unsigned calls=16000;
    constexpr ULONGLONG stepMs=4;
    const auto process=GetCurrentProcess();
    const auto measureCpu=[&] {
        FILETIME birth{},exit{},kernel{},user{};
        check(GetProcessTimes(process,&birth,&exit,&kernel,&user)!=FALSE,"process CPU counter unavailable");
        const auto ticks=[](FILETIME t){return (static_cast<ULONGLONG>(t.dwHighDateTime)<<32)|t.dwLowDateTime;};
        return ticks(kernel)+ticks(user);
    };
    LARGE_INTEGER frequency{};
    check(QueryPerformanceFrequency(&frequency)!=FALSE,"wall clock frequency unavailable");
    overlaySettingsCostFile=file;fse=false;
    check(!eligible(),"warm synthetic file and inactive platform");
    json rows=json::array();
    for(unsigned pair=0;pair<6;++pair){
        for(unsigned order=0;order<2;++order){
            const bool after=((pair+order)%2)!=0;
            const auto settingsBefore=overlaySettingsReads,platformBefore=platformReads;
            unsigned admitted=0;
            backgroundUiTick+=fseCacheMs;
            ULONGLONG cyclesBefore=0,cyclesAfter=0;
            LARGE_INTEGER start{},end{};
            const auto cpuBefore=measureCpu();
            check(QueryProcessCycleTime(process,&cyclesBefore)!=FALSE&&QueryPerformanceCounter(&start)!=FALSE,"cost start counters unavailable");
            for(unsigned i=0;i<calls;++i){
                // A retains the original settings-first predicate; both arms use the same platform cache.
                admitted+=after?eligible():(gameOverlayEnabled()&&(g_gameOverlay.active()||fseActive()));
                backgroundUiTick+=stepMs;
            }
            check(QueryPerformanceCounter(&end)!=FALSE&&QueryProcessCycleTime(process,&cyclesAfter)!=FALSE,"cost end counters unavailable");
            const auto cpuAfter=measureCpu();
            const auto refreshes=static_cast<unsigned>((calls*stepMs)/fseCacheMs);
            check(!admitted&&platformReads-platformBefore==refreshes,"same denial and refresh cadence");
            check(overlaySettingsReads-settingsBefore==(after?refreshes:calls),"verified full synthetic file reads");
            rows.push_back({{"pair",pair},{"arm",after?"B":"A"},{"settingsReads",overlaySettingsReads-settingsBefore},
                {"platformReads",platformReads-platformBefore},{"cycles",cyclesAfter-cyclesBefore},
                {"cpuMs",static_cast<double>(cpuAfter-cpuBefore)/10000.0},
                {"wallMs",static_cast<double>(end.QuadPart-start.QuadPart)*1000.0/frequency.QuadPart}});
        }
    }
    return {{"callsPerArm",calls},{"simulatedStepMs",stepMs},{"scope","runtime eligibility with synthetic real file I/O, not full product"},{"rows",rows}};
}
#if defined(YMCC_ISOLATION_HID_PORT_INCLUDE)
namespace isolationPortTest {
static bool bindDetailEnabled=true;
static bool domainLogEnabled(const char*){return bindDetailEnabled;}
enum class Fault {None,Open,Event,Attributes,Preparsed,Caps,Buttons,ButtonCount,Values,ValueCount,Usage,ReportBytes,ExtraValue,AxisRange,DataCapacity,Reset,Begin,Parse,MissingAxis,MetadataAllocation,BufferAllocation};
#if defined(YMCC_ISOLATION_HID_PORT_R3)
static constexpr const char* fixtureRevision="R3-exact-live-interface-reenumeration";
static const GUID kYeManGuidDeviceInterfaceHid{0x4d1e55b2,0xf16f,0x11cf,{0x88,0xcb,0,0x11,0x11,0,0,0x30}};
struct FakeNode {
    DEVINST node=0,parent=0,xusb=0;
    std::wstring instance,path;
    bool present=true;
    Fault metadataFault=Fault::None;
};
struct FakeTopology {
    bool enabled=false;
    std::vector<FakeNode> nodes;
    std::wstring slotPath;
    CONFIGRET locateResult=CR_SUCCESS,childResult=CR_SUCCESS,siblingResult=CR_SUCCESS,listResult=CR_SUCCESS;
    unsigned childCalls=0,siblingCalls=0,listCalls=0;
};
#endif
struct FakeIo {
    Fault fault=Fault::None;
#if defined(YMCC_ISOLATION_HID_PORT_R3)
    FakeTopology topology;
    unsigned readOpens=0,probeOpens=0;
    DWORD openedAccess=0;
    std::vector<std::wstring> readPaths,probePaths;
#endif

    bool device=false,event=false,prep=false,terminal=false,cancelled=false,button=false,completionSuccess=true,synchronous=false;
    bool sourceMatches=true,interfaceKnown=true,rootMatches=true;
    DWORD error=ERROR_SUCCESS,completionBytes=15;
    unsigned opens=0,events=0,preps=0,frees=0,closes=0,reads=0,cancels=0,parses=0,completions=0;
    unsigned closeFailures=0,freeFailures=0;
    ULONGLONG tick=100;
    OVERLAPPED* pending=nullptr;
    BYTE* buffer=nullptr;
#if defined(YMCC_ISOLATION_HID_PERMIT_PORT)
    void (*afterCompletion)()=nullptr;
#endif
    HANDLE deviceHandle=reinterpret_cast<HANDLE>(std::uintptr_t{0x1101});
    HANDLE eventHandle=reinterpret_cast<HANDLE>(std::uintptr_t{0x2201});
    std::vector<std::string> calls;
    std::wstring path,instance=L"HID\\VID_045E&PID_028E\\EXACT";
    std::string verifiedRoot,verifiedInstance;
};
static FakeIo io;
static void reset(Fault fault=Fault::None){check(!io.device&&!io.event&&!io.prep&&!io.pending,"previous fake Port resources returned before next scenario");io=FakeIo{};io.fault=fault;}
#if defined(YMCC_ISOLATION_HID_PORT_R3)
static FakeNode* nodeByInstance(const std::wstring& instance){for(auto& node:io.topology.nodes)if(node.instance==instance)return &node;return nullptr;}
static FakeNode* nodeByPath(const std::wstring& path){for(auto& node:io.topology.nodes)if(node.path==path&&!path.empty())return &node;return nullptr;}
static FakeNode* nodeById(DEVINST value){for(auto& node:io.topology.nodes)if(node.node==value)return &node;return nullptr;}
static bool livePath(const std::wstring& path){const auto* node=nodeByPath(path);return node&&node->present;}
static CONFIGRET CM_Locate_DevNodeW(PDEVINST out,DEVINSTID_W instance,ULONG flags){
    check(out&&instance&&flags==CM_LOCATE_DEVNODE_NORMAL,"fake locate requires explicit instance and normal flags");
    if(io.topology.locateResult!=CR_SUCCESS)return io.topology.locateResult;
    const auto* node=nodeByInstance(instance);if(!node||!node->present)return CR_NO_SUCH_DEVNODE;*out=node->node;return CR_SUCCESS;
}
static CONFIGRET CM_Get_Child(PDEVINST out,DEVINST parent,ULONG flags){
    ++io.topology.childCalls;check(out&&!flags&&io.topology.childCalls<=256,"fake child traversal is explicit and bounded");
    if(io.topology.childResult!=CR_SUCCESS)return io.topology.childResult;
    for(const auto& node:io.topology.nodes)if(node.parent==parent&&node.present){*out=node.node;return CR_SUCCESS;}return CR_NO_SUCH_DEVNODE;
}
static CONFIGRET CM_Get_Sibling(PDEVINST out,DEVINST current,ULONG flags){
    ++io.topology.siblingCalls;check(out&&!flags&&io.topology.siblingCalls<=256,"fake sibling traversal is explicit and bounded");
    if(io.topology.siblingResult!=CR_SUCCESS)return io.topology.siblingResult;
    const auto* source=nodeById(current);if(!source)return CR_NO_SUCH_DEVNODE;bool found=false;
    for(const auto& node:io.topology.nodes){if(node.node==current){found=true;continue;}if(found&&node.parent==source->parent&&node.present){*out=node.node;return CR_SUCCESS;}}return CR_NO_SUCH_DEVNODE;
}
static CONFIGRET CM_Get_Device_IDW(DEVINST current,PWSTR output,ULONG count,ULONG flags){
    check(output&&count&&!flags,"fake device ID lookup uses an explicit bounded buffer");const auto* node=nodeById(current);
    if(!node||!node->present)return CR_NO_SUCH_DEVNODE;if(count<=node->instance.size())return CR_BUFFER_SMALL;
    std::copy(node->instance.begin(),node->instance.end(),output);output[node->instance.size()]=0;return CR_SUCCESS;
}
static std::vector<wchar_t> presentInterfaces(DEVINSTID_W instance){
    check(instance!=nullptr,"interface enumeration is scoped to one exact instance, never all devices");
    const auto* node=nodeByInstance(instance);std::vector<wchar_t> result;
    if(node&&node->present&&node->path.find(L"\\\\?\\hid#")==0){result.assign(node->path.begin(),node->path.end());result.push_back(0);}result.push_back(0);return result;
}
static CONFIGRET CM_Get_Device_Interface_List_SizeW(PULONG count,LPGUID guid,DEVINSTID_W instance,ULONG flags){
    check(count&&guid&&flags==CM_GET_DEVICE_INTERFACE_LIST_PRESENT,"interface list sizing requests PRESENT for an exact instance");
    if(io.topology.listResult!=CR_SUCCESS)return io.topology.listResult;*count=static_cast<ULONG>(presentInterfaces(instance).size());return CR_SUCCESS;
}
static CONFIGRET CM_Get_Device_Interface_ListW(LPGUID guid,DEVINSTID_W instance,PZZWSTR output,ULONG count,ULONG flags){
    ++io.topology.listCalls;check(guid&&output&&flags==CM_GET_DEVICE_INTERFACE_LIST_PRESENT&&io.topology.listCalls<=256,"interface enumeration is bounded and PRESENT only");
    if(io.topology.listResult!=CR_SUCCESS)return io.topology.listResult;const auto value=presentInterfaces(instance);if(count<value.size())return CR_BUFFER_SMALL;
    std::copy(value.begin(),value.end(),output);return CR_SUCCESS;
}
static void HidD_GetHidGuid(LPGUID guid){check(guid!=nullptr,"fake HID class GUID has explicit output");*guid={0x4d1e55b2,0xf16f,0x11cf,{0x88,0xcb,0,0x11,0x11,0,0,0x30}};}
#endif
static DWORD GetLastError(){return io.error;}
static ULONGLONG GetTickCount64(){return io.tick;}
static HANDLE CreateFileW(LPCWSTR path,DWORD access,DWORD sharing,LPSECURITY_ATTRIBUTES security,DWORD creation,DWORD flags,HANDLE existing){
    ++io.opens;io.calls.push_back("open");io.path=path;
#if defined(YMCC_ISOLATION_HID_PORT_R3)
    if(io.topology.enabled){
        check((access==0||access==GENERIC_READ)&&sharing==(FILE_SHARE_READ|FILE_SHARE_WRITE)&&!security&&creation==OPEN_EXISTING&&!existing,"R3 opens only metadata-zero-access or shared read, never writes");
        check(flags==(access==GENERIC_READ?FILE_FLAG_OVERLAPPED:FILE_ATTRIBUTE_NORMAL),"R3 reader uses OVERLAPPED and zero-access metadata probe uses NORMAL flags exactly");
        if(!livePath(path)){io.error=ERROR_FILE_NOT_FOUND;return INVALID_HANDLE_VALUE;}
        if(access==GENERIC_READ){++io.readOpens;io.readPaths.push_back(path);}else{++io.probeOpens;io.probePaths.push_back(path);}
        io.openedAccess=access;
    }else
#endif
    check(access==GENERIC_READ&&sharing==(FILE_SHARE_READ|FILE_SHARE_WRITE)&&!security&&creation==OPEN_EXISTING&&flags==FILE_FLAG_OVERLAPPED&&!existing,"production Port opens only shared read-only overlapped interface");
    if(io.fault==Fault::Open){io.error=ERROR_ACCESS_DENIED;return INVALID_HANDLE_VALUE;}
    check(!io.device&&!io.pending,"production Port cannot open over an unreaped fake device");io.device=true;return io.deviceHandle;
}
static HANDLE CreateEventW(LPSECURITY_ATTRIBUTES security,BOOL manual,BOOL initial,LPCWSTR name){
    ++io.events;check(!security&&manual&&!initial&&!name,"production Port creates a private manual-reset unsignalled event");
    if(io.fault==Fault::Event){io.error=ERROR_NOT_ENOUGH_MEMORY;return nullptr;}io.event=true;return io.eventHandle;
}
static BOOL CloseHandle(HANDLE handle){
    check(!io.pending,"production lifecycle cannot close a handle before terminal I/O is observed");++io.closes;
    if(io.closeFailures){--io.closeFailures;io.error=ERROR_GEN_FAILURE;return FALSE;}
    if(handle==io.deviceHandle){check(io.device,"fake device closes exactly once");io.device=false;return TRUE;}
    check(handle==io.eventHandle&&io.event,"only owned fake event can close");io.event=false;return TRUE;
}
static DWORD WaitForSingleObject(HANDLE event,DWORD timeout){check(event==io.eventHandle&&io.event&&timeout==0,"production completion uses only nonblocking fake event observation");return io.terminal?WAIT_OBJECT_0:WAIT_TIMEOUT;}
static BOOL ResetEvent(HANDLE event){check(event==io.eventHandle&&io.event,"production resets its owned fake event");if(io.fault==Fault::Reset)return FALSE;io.terminal=false;return TRUE;}
static BOOL CancelIoEx(HANDLE device,LPOVERLAPPED pending){
    check(device==io.deviceHandle&&io.device&&pending==io.pending,"production cancellation targets the exact pending read");++io.cancels;io.cancelled=true;return TRUE;
}
static BOOL GetOverlappedResult(HANDLE device,LPOVERLAPPED pending,LPDWORD bytes,BOOL wait){
    check(device==io.deviceHandle&&io.device&&pending==io.pending&&!wait,"production reaps only its own fake operation without waiting");
    if(!io.terminal){io.error=ERROR_IO_INCOMPLETE;return FALSE;}
    *bytes=io.completionBytes;io.pending=nullptr;++io.completions;io.error=io.completionSuccess?ERROR_SUCCESS:ERROR_OPERATION_ABORTED;
#if defined(YMCC_ISOLATION_HID_PERMIT_PORT)
    if(auto callback=std::exchange(io.afterCompletion,nullptr))callback();
#endif
    return io.completionSuccess?TRUE:FALSE;
}
static void complete(bool button,bool success=true,DWORD bytes=15){
    check(io.pending&&!io.terminal,"fake completion requires one live unfinished production read");io.button=button;io.completionSuccess=success;io.completionBytes=bytes;io.terminal=true;io.buffer[0]=0;io.pending->Internal=success?0:ERROR_OPERATION_ABORTED;
}
static BOOL ReadFile(HANDLE device,LPVOID buffer,DWORD bytes,LPDWORD immediate,LPOVERLAPPED pending){
#if defined(YMCC_ISOLATION_HID_PORT_R3)
    check(!io.topology.enabled||io.openedAccess==GENERIC_READ,"zero-access metadata probes cannot submit input reads");
#endif
    ++io.reads;check(device==io.deviceHandle&&io.device&&io.event&&!io.pending&&buffer&&bytes==15&&!immediate&&pending&&pending->hEvent==io.eventHandle,"production submits one exact-size overlapped read with stable storage");
    if(io.fault==Fault::Begin){io.error=ERROR_GEN_FAILURE;return FALSE;}
    io.pending=pending;io.buffer=static_cast<BYTE*>(buffer);io.cancelled=false;io.terminal=false;pending->Internal=0x103;
    if(io.synchronous){complete(false);return TRUE;}io.error=ERROR_IO_PENDING;return FALSE;
}
static bool sameXusbSource(const std::wstring& path,const std::wstring& slot,bool requireXusb=false){
    (void)requireXusb;
    io.calls.push_back("same-xusb");check(!path.empty()&&!slot.empty(),"exact interface and slot paths reach same-XUSB proof");
#if defined(YMCC_ISOLATION_HID_PORT_R3)
    if(io.topology.enabled){const auto* candidate=nodeByPath(path);const auto* selected=nodeByPath(slot);return io.sourceMatches&&candidate&&selected&&candidate->present&&selected->present&&candidate->xusb&&candidate->xusb==selected->xusb&&slot==io.topology.slotPath;}
#endif
    return io.sourceMatches;
}
namespace ymccBackgroundUi {
static bool interfaceNode(const std::wstring& path,DEVINST& node,std::wstring& id){
    io.calls.push_back("interface");check(path.find(L"\\\\?\\")==0,"production resolves the actual interface path before root verification");if(!io.interfaceKnown)return false;
#if defined(YMCC_ISOLATION_HID_PORT_R3)
    if(io.topology.enabled){const auto* value=nodeByPath(path);if(!value||!value->present)return false;node=value->node;id=value->instance;return true;}
#endif
    node=77;id=io.instance;return true;
}
}
namespace ymcc {
namespace controllerhid=::ymcc::controllerhid;
namespace isolationhid=::ymcc::isolationhid;
namespace targetReturn::physicalPath {
struct Result {bool accepted;bool proven()const{return accepted;}};
static Result verify(const std::string& root,const std::string& instance){
    io.calls.push_back("verify");io.verifiedRoot=root;io.verifiedInstance=instance;
    check(instance.find("\\\\?\\")!=0,"root proof receives an instance ID rather than interface path");
#if defined(YMCC_ISOLATION_HID_PORT_R3)
    if(io.topology.enabled){const auto* source=nodeByInstance(U2W(instance));unsigned hops=0;while(source&&++hops<=32){if(W2U(source->instance)==root)return {io.rootMatches};source=nodeById(source->parent);}return {false};}
#endif
    check(instance==W2U(io.instance),"legacy proof receives the exact resolved instance ID");return {io.rootMatches};
}
}
}
static Fault activeFault(){
#if defined(YMCC_ISOLATION_HID_PORT_R3)
    if(io.topology.enabled){const auto* node=nodeByPath(io.path);if(node&&node->metadataFault!=Fault::None)return node->metadataFault;}
#endif
    return io.fault;
}
static BOOLEAN HidD_GetAttributes(HANDLE device,PHIDD_ATTRIBUTES attributes){check(device==io.deviceHandle&&io.device&&attributes->Size==sizeof(*attributes),"production attributes use only the fake opened handle");if(activeFault()==Fault::Attributes)return FALSE;attributes->VendorID=0x045e;attributes->ProductID=0x028e;return TRUE;}
static BOOLEAN HidD_GetPreparsedData(HANDLE device,PHIDP_PREPARSED_DATA* data){check(device==io.deviceHandle&&io.device,"preparsed metadata uses only fake device");if(activeFault()==Fault::Preparsed)return FALSE;io.prep=true;++io.preps;*data=reinterpret_cast<PHIDP_PREPARSED_DATA>(std::uintptr_t{0x3301});return TRUE;}
static BOOLEAN HidD_FreePreparsedData(PHIDP_PREPARSED_DATA data){check(io.prep&&data==reinterpret_cast<PHIDP_PREPARSED_DATA>(std::uintptr_t{0x3301})&&!io.pending,"preparsed metadata is freed after pending I/O returns");if(io.freeFailures){--io.freeFailures;return FALSE;}io.prep=false;++io.frees;return TRUE;}
static NTSTATUS HidP_GetCaps(PHIDP_PREPARSED_DATA data,PHIDP_CAPS caps){
    check(data&&io.prep,"caps are read from fake preparsed metadata");if(activeFault()==Fault::Caps)return HIDP_STATUS_INVALID_PREPARSED_DATA;
    *caps={};caps->UsagePage=1;caps->Usage=activeFault()==Fault::Usage?4:5;caps->InputReportByteLength=activeFault()==Fault::ReportBytes?257:15;caps->NumberInputDataIndices=16;caps->NumberLinkCollectionNodes=4;caps->NumberInputButtonCaps=1;caps->NumberInputValueCaps=activeFault()==Fault::ExtraValue?7:6;return HIDP_STATUS_SUCCESS;
}
static NTSTATUS HidP_GetButtonCaps(HIDP_REPORT_TYPE type,PHIDP_BUTTON_CAPS caps,PUSHORT count,PHIDP_PREPARSED_DATA data){
    check(type==HidP_Input&&data&&io.prep&&*count==1,"production requests complete button caps without truncation");if(activeFault()==Fault::Buttons)return HIDP_STATUS_INVALID_PREPARSED_DATA;
    caps[0]={};caps[0].UsagePage=9;caps[0].IsRange=TRUE;caps[0].IsAbsolute=TRUE;caps[0].Range.UsageMin=1;caps[0].Range.UsageMax=10;caps[0].Range.DataIndexMin=0;caps[0].Range.DataIndexMax=9;if(activeFault()==Fault::ButtonCount)*count=0;return HIDP_STATUS_SUCCESS;
}
static NTSTATUS HidP_GetValueCaps(HIDP_REPORT_TYPE type,PHIDP_VALUE_CAPS caps,PUSHORT count,PHIDP_PREPARSED_DATA data){
    check(type==HidP_Input&&data&&io.prep&&*count==(activeFault()==Fault::ExtraValue?7:6),"production requests every declared value cap");
    if(activeFault()==Fault::Values)return HIDP_STATUS_INVALID_PREPARSED_DATA;
    const std::array<USHORT,6> usages{0x30,0x31,0x33,0x34,0x32,0x39};
    for(unsigned index=0;index<*count;++index){auto& value=caps[index];value={};value.UsagePage=1;value.IsAbsolute=TRUE;value.ReportCount=1;value.NotRange.Usage=usages[index%6];value.NotRange.DataIndex=static_cast<USHORT>(10+index);value.BitSize=index==5?4:16;value.LogicalMin=index==5?1:0;value.LogicalMax=index==5?8:65535;value.LinkCollection=index<2?1:index<4?2:index==4?3:0;}
    if(activeFault()==Fault::AxisRange)caps[0].LogicalMax=131071;if(activeFault()==Fault::ValueCount)--*count;return HIDP_STATUS_SUCCESS;
}
static ULONG HidP_MaxDataListLength(HIDP_REPORT_TYPE type,PHIDP_PREPARSED_DATA data){check(type==HidP_Input&&data&&io.prep,"production capacity is obtained from full fake descriptor");return activeFault()==Fault::DataCapacity?65:16;}
static NTSTATUS HidP_GetData(HIDP_REPORT_TYPE type,PHIDP_DATA data,PULONG count,PHIDP_PREPARSED_DATA prep,PCHAR buffer,ULONG bytes){
    ++io.parses;check(type==HidP_Input&&prep&&io.prep&&buffer==reinterpret_cast<PCHAR>(io.buffer)&&bytes==15&&*count==16,"production parser receives the exact completed report and full descriptor capacity");if(activeFault()==Fault::Parse)return HIDP_STATUS_INVALID_REPORT_LENGTH;
    unsigned used=0;for(unsigned index=0;index<(activeFault()==Fault::MissingAxis?5u:6u);++index){data[used]={};data[used].DataIndex=static_cast<USHORT>(10+index);data[used].RawValue=index==5?0:32768;++used;}
    if(io.button){data[used]={};data[used].DataIndex=0;data[used].On=TRUE;++used;}*count=used;return HIDP_STATUS_SUCCESS;
}
template<class Value> struct PortAllocator {
    using value_type=Value;
    PortAllocator()=default;
    template<class Other> PortAllocator(const PortAllocator<Other>&){}
    Value* allocate(std::size_t count){
        if((io.fault==Fault::MetadataAllocation&&(std::is_same_v<Value,::ymcc::controllerhid::ButtonCaps>||std::is_same_v<Value,::ymcc::controllerhid::ValueCaps>))||(io.fault==Fault::BufferAllocation&&std::is_same_v<Value,BYTE>))throw std::bad_alloc{};
        return std::allocator<Value>{}.allocate(count);
    }
    void deallocate(Value* value,std::size_t count){std::allocator<Value>{}.deallocate(value,count);}
    template<class Other> bool operator==(const PortAllocator<Other>&)const{return true;}
};
namespace isolationPortStd {
using namespace ::std;
template<class Value> using vector=::std::vector<Value,PortAllocator<Value>>;
}
#define CreateFileW(...) (::isolationPortTest::CreateFileW)(__VA_ARGS__)
#define CreateEventW(...) (::isolationPortTest::CreateEventW)(__VA_ARGS__)
#define CloseHandle(...) (::isolationPortTest::CloseHandle)(__VA_ARGS__)
#define WaitForSingleObject(...) (::isolationPortTest::WaitForSingleObject)(__VA_ARGS__)
#define ResetEvent(...) (::isolationPortTest::ResetEvent)(__VA_ARGS__)
#define CancelIoEx(...) (::isolationPortTest::CancelIoEx)(__VA_ARGS__)
#define GetOverlappedResult(...) (::isolationPortTest::GetOverlappedResult)(__VA_ARGS__)
#define ReadFile(...) (::isolationPortTest::ReadFile)(__VA_ARGS__)
#define GetLastError(...) (::isolationPortTest::GetLastError)(__VA_ARGS__)
#define GetTickCount64(...) (::isolationPortTest::GetTickCount64)(__VA_ARGS__)
#define HidD_GetAttributes(...) (::isolationPortTest::HidD_GetAttributes)(__VA_ARGS__)
#define HidD_GetPreparsedData(...) (::isolationPortTest::HidD_GetPreparsedData)(__VA_ARGS__)
#define HidD_FreePreparsedData(...) (::isolationPortTest::HidD_FreePreparsedData)(__VA_ARGS__)
#define HidP_GetCaps(...) (::isolationPortTest::HidP_GetCaps)(__VA_ARGS__)
#define HidP_GetButtonCaps(...) (::isolationPortTest::HidP_GetButtonCaps)(__VA_ARGS__)
#define HidP_GetValueCaps(...) (::isolationPortTest::HidP_GetValueCaps)(__VA_ARGS__)
#define HidP_MaxDataListLength(...) (::isolationPortTest::HidP_MaxDataListLength)(__VA_ARGS__)
#define HidP_GetData(...) (::isolationPortTest::HidP_GetData)(__VA_ARGS__)
#if defined(YMCC_ISOLATION_HID_PORT_R3)
#define CM_Locate_DevNodeW(...) (::isolationPortTest::CM_Locate_DevNodeW)(__VA_ARGS__)
#define CM_Get_Child(...) (::isolationPortTest::CM_Get_Child)(__VA_ARGS__)
#define CM_Get_Sibling(...) (::isolationPortTest::CM_Get_Sibling)(__VA_ARGS__)
#define CM_Get_Device_IDW(...) (::isolationPortTest::CM_Get_Device_IDW)(__VA_ARGS__)
#define CM_Get_Device_Interface_List_SizeW(...) (::isolationPortTest::CM_Get_Device_Interface_List_SizeW)(__VA_ARGS__)
#define CM_Get_Device_Interface_ListW(...) (::isolationPortTest::CM_Get_Device_Interface_ListW)(__VA_ARGS__)
#define HidD_GetHidGuid(...) (::isolationPortTest::HidD_GetHidGuid)(__VA_ARGS__)
#endif
#define std isolationPortStd
#include YMCC_ISOLATION_HID_OEM_INCLUDE
enum class InspectionStage {Unobserved};
#include YMCC_ISOLATION_HID_DEVICE_INCLUDE
static DWORD (WINAPI* g_ymccXInputGetCapabilities14)(DWORD,DWORD,XINPUT_CAPABILITIES*)=nullptr;
#include YMCC_ISOLATION_HID_PORT_INCLUDE
#undef std
#if defined(YMCC_ISOLATION_HID_PORT_R3)
#undef CM_Locate_DevNodeW
#undef CM_Get_Child
#undef CM_Get_Sibling
#undef CM_Get_Device_IDW
#undef CM_Get_Device_Interface_List_SizeW
#undef CM_Get_Device_Interface_ListW
#undef HidD_GetHidGuid
#endif
#undef CreateFileW
#undef CreateEventW
#undef CloseHandle
#undef WaitForSingleObject
#undef ResetEvent
#undef CancelIoEx
#undef GetOverlappedResult
#undef ReadFile
#undef GetLastError
#undef GetTickCount64
#undef HidD_GetAttributes
#undef HidD_GetPreparsedData
#undef HidD_FreePreparsedData
#undef HidP_GetCaps
#undef HidP_GetButtonCaps
#undef HidP_GetValueCaps
#undef HidP_MaxDataListLength
#undef HidP_GetData
static auto key(){return ::ymcc::isolationhid::Key{1,2,3,4,5,0,L"USB\\VID_045E&PID_028E\\ROOT",L"\\\\?\\hid#vid_045e&pid_028e#exact#{guid}",L"\\\\?\\xusb#exact"};}
static void assertReturned(const Port& port){check(port.returned()&&!io.device&&!io.event&&!io.prep&&!io.pending&&io.preps==io.frees,"actual production Port returns every fake handle, event and preparsed allocation");}
#if defined(YMCC_ISOLATION_HID_PORT_R3)
static void prepareTopology(const ::ymcc::isolationhid::Key& source,bool reverse=false){
    io.topology.enabled=true;io.topology.slotPath=source.slotPath;
    io.topology.nodes={
        {10,0,0,source.root,L"",true},
        {11,10,11,L"USB\\VID_045E&PID_028E\\XUSB",source.slotPath,true},
        {12,11,11,reverse?L"HID\\VID_045E&PID_028E&IG_02\\OLD":L"HID\\VID_045E&PID_028E&IG_03\\OLD",source.preferredPath,true},
        {13,11,11,reverse?L"HID\\VID_045E&PID_028E&IG_03\\NEW":L"HID\\VID_045E&PID_028E&IG_02\\NEW",
            reverse?L"\\\\?\\hid#vid_045e&pid_028e&ig_03#new#{guid}":L"\\\\?\\hid#vid_045e&pid_028e&ig_02#new#{guid}",false},
        {20,0,0,L"USB\\VID_045E&PID_028E\\FOREIGN",L"",true},
        {21,20,21,L"USB\\VID_045E&PID_028E\\FOREIGN-XUSB",L"\\\\?\\xusb#foreign",true},
        {22,21,21,L"HID\\VID_045E&PID_028E&IG_02\\FOREIGN",L"\\\\?\\hid#vid_045e&pid_028e&ig_02#foreign#{guid}",true}
    };
}
static json lastBindReceipt(){
    for(auto entry=logs.rbegin();entry!=logs.rend();++entry)
        if(entry->at("event")=="native-isolation-shared-hid-bind"||entry->at("event")=="native-isolation-shared-hid-bind-boundary")return entry->at("data");
    throw std::runtime_error("R3 actual Port must emit its bind receipt");
}
static void checkBindReceipt(const char* stage,const std::wstring& chosen){
    const auto receipt=lastBindReceipt();
    check(receipt.at("stage")==stage&&receipt.contains("preferredStage")&&receipt.contains("configRet"),"R3 actual receipt preserves selected stage, preferred stage and CM result");
    check(receipt.at("path")==W2U(chosen)&&receipt.at("access")=="shared-read-only-overlapped"&&!receipt.at("inputDeliveryProven").get<bool>(),"R3 receipt identifies actual chosen path without claiming hardware delivery");
}
static void checkBindLanes(){
    using Reader=::ymcc::isolationhid::Reader<Port>;using Frame=::ymcc::controllerhid::Frame;
    auto source=key();
    for(const bool detail:{false,true}){
        bindDetailEnabled=detail;reset(Fault::Event);prepareTopology(source);logs.clear();
        Reader reader;Frame frame;std::uint64_t seq=0,tick=0;
        for(unsigned i=0;i<6;++i)check(!reader.read(&source,100+250*i,frame,seq,tick),"faulted bind produces no report");
        check(io.readOpens==4,"receipt routing keeps four actual opens");
        std::vector<json> binds;
        for(const auto& row:logs)if(row.at("event")=="native-isolation-shared-hid-bind"||row.at("event")=="native-isolation-shared-hid-bind-boundary")binds.push_back(row);
        check(binds.size()==(detail?4u:2u),"unchanged middle failures only enter the detailed lane");
        check(binds.front().at("event")=="native-isolation-shared-hid-bind-boundary"&&binds.front().at("data").at("boundary")=="first-failure"&&binds.front().at("data").at("attempt")==1,"first failed attempt is resident");
        check(binds.back().at("event")=="native-isolation-shared-hid-bind-boundary"&&binds.back().at("data").at("boundary")=="bind-attempt-limit"&&binds.back().at("data").at("attempt")==4,"fourth failed attempt retains the limit receipt");
        if(detail)check(binds.at(1).at("event")=="native-isolation-shared-hid-bind"&&binds.at(2).at("event")=="native-isolation-shared-hid-bind","detail-on intermediate attempts keep their original event name");
        auto next=source;++next.topology;
        check(!reader.read(&next,1750,frame,seq,tick)&&lastBindReceipt().at("boundary")=="first-failure"&&lastBindReceipt().at("attempt")==1,"topology change starts a fresh first failure");
        check(reader.retire(),"failed attempts retire without extra resources");
    }
    bindDetailEnabled=false;reset(Fault::Event);prepareTopology(source);logs.clear();
    Reader reader;Frame frame;std::uint64_t seq=0,tick=0;
    check(!reader.read(&source,100,frame,seq,tick),"injected event creation fails");
    io.fault=Fault::None;nodeById(12)->present=false;
    check(!reader.read(&source,350,frame,seq,tick)&&lastBindReceipt().at("boundary")=="failure-changed"&&lastBindReceipt().at("stage")=="no-current-game-interface","changed failure stage is resident with detail disabled");
    nodeById(12)->present=true;
    check(!reader.read(&source,600,frame,seq,tick)&&reader.port().pending()&&lastBindReceipt().at("boundary")=="bound-after-failure"&&!lastBindReceipt().at("inputDeliveryProven").get<bool>(),"rebind is a resident receipt before completion of any report");
    complete(false);check(reader.retire(),"recovered binding retires after fake completion");
    bindDetailEnabled=true;
}
static void checkReenumeration(){
    using Reader=::ymcc::isolationhid::Reader<Port>;using Frame=::ymcc::controllerhid::Frame;
    auto source=key();source.preferredPath=L"\\\\?\\hid#vid_045e&pid_028e&ig_03#old#{guid}";
    for(const bool reverse:{false,true}){
        auto original=source;
        if(reverse)original.preferredPath=L"\\\\?\\hid#vid_045e&pid_028e&ig_02#old#{guid}";
        reset();prepareTopology(original,reverse);
        Reader reader;Frame frame;std::uint64_t sequence=0,tick=0;
        check(!reader.read(&original,100,frame,sequence,tick)&&reader.port().pending(),"R3 starts original live HID read through actual Port");
        complete(true);check(reader.read(&original,110,frame,sequence,tick)&&frame.pad.wButtons==XINPUT_GAMEPAD_A&&sequence==1,"R3 original HID delivers genuine DOWN");
        complete(false);check(reader.read(&original,120,frame,sequence,tick)&&!frame.pad.wButtons&&sequence==2,"R3 original HID delivers genuine UP");
        nodeById(12)->present=false;nodeById(13)->present=!reverse;auto replacement=original;++replacement.topology;++replacement.occupant;
        check(!reader.read(&replacement,130,frame,sequence,tick)&&io.cancels==1&&io.readOpens==1,"R3 reenumeration cannot bind alternate while old HID read is nonterminal");
        complete(true);const auto oldParses=io.parses;
        std::uint64_t reboundAt=140;
        check(!reader.read(&replacement,reboundAt,frame,sequence,tick)&&io.parses==oldParses&&sequence==2,"R3 discards late old HID DOWN before fresh bind");
        if(reverse){
            check(!reader.port().pending()&&io.readOpens==1,"Win5 old HID retires without opening a reader while no current game interface is visible");
            const auto missing=lastBindReceipt();
            check(missing.at("stage")=="no-current-game-interface"&&missing.at("boundary")=="first-failure"&&
                missing.at("preferredStage")=="interface-ancestry"&&missing.at("error")==ERROR_INVALID_DATA&&
                missing.at("attempt")==1&&missing.at("edge")==original.edge,"Win5 stale IG_02 retains its failed attempt and isolation edge");
            nodeById(13)->present=true;
            check(!reader.read(&replacement,reboundAt+210,frame,sequence,tick)&&!reader.port().pending()&&io.readOpens==1&&sequence==2,
                "Win5 delayed IG_03 waits for the existing retry with no stale report");
            reboundAt+=250;
            check(!reader.read(&replacement,reboundAt,frame,sequence,tick)&&sequence==2,"Win5 successful bind alone does not deliver an input report");
            const auto recovery=lastBindReceipt();
            check(recovery.at("attempt")==2&&recovery.at("boundary")=="bound-after-failure","Win5 retry recovers on the same key without a further topology change");
        }
        check(reader.port().pending(),"R3 alternate binding starts a fresh read");
        const auto chosen=nodeById(13)->path;
        checkBindReceipt("bound-current",chosen);check(lastBindReceipt().at("configRet")==CR_SUCCESS,"R3 successful alternate reports successful complete inventory");
        check(lastBindReceipt().at("preferredPath")==W2U(original.preferredPath)&&lastBindReceipt().at("edge")==original.edge,"R3 rebind receipt preserves the stale preference and same isolation edge");
        check(io.readPaths==std::vector<std::wstring>{original.preferredPath,chosen}&&io.probeOpens>0,"R3 opens GENERIC_READ only on original HID then unique live alternate");
        check(std::find(io.probePaths.begin(),io.probePaths.end(),nodeById(22)->path)==io.probePaths.end(),"R3 bounded root enumeration does not probe foreign USB subtree");
        for(unsigned report=0;report<4;++report){const bool down=report%2==0;complete(down);check(reader.read(&replacement,reboundAt+10+report,frame,sequence,tick)&&frame.pad.wButtons==(down?XINPUT_GAMEPAD_A:0)&&sequence==3+report,"R3 rebound real Port delivers each fresh DOWN and UP in order");}
        const auto heldSequence=sequence;check(reader.read(&replacement,reboundAt+20,frame,sequence,tick)&&sequence==heldSequence&&!frame.pad.wButtons,"R3 pending held UP is not a fresh report");
        check(!reader.read(nullptr,reboundAt+30,frame,sequence,tick)&&io.cancels==2&&!reader.port().canBind(),"R3 permit revocation retires current pending read without rebind");
        complete(true);const auto beforeRetireParses=io.parses;check(reader.retire()&&io.parses==beforeRetireParses,"R3 revocation discards late DOWN and returns actual Port resources");assertReturned(reader.port());
        std::cout<<json{{"case",reverse?"R3-old-IG02-to-unique-live-IG03":"R3-old-IG03-to-unique-live-IG02"},{"fixtureRevision",fixtureRevision},{"fieldReference",reverse?json("Win5-20261119-004933-edge-34"):json(nullptr)},{"delayedAlternate",reverse},{"freshReboundReports",4},{"oldPendingRebindBlocked",true},{"foreignSubtreeUntouched",true},{"revocationLateDownDiscarded",true}}.dump()<<'\n';
    }
    for(unsigned rejection=0;rejection<3;++rejection){reset();prepareTopology(source);nodeById(12)->present=false;nodeById(13)->present=true;
        if(rejection==0){nodeById(13)->xusb=21;}
        if(rejection==1)io.topology.nodes.push_back({14,11,11,L"HID\\VID_045E&PID_028E&IG_01\\SECOND",L"\\\\?\\hid#vid_045e&pid_028e&ig_01#second#{guid}",true});
        if(rejection==2)nodeById(11)->present=false;
        Reader reader;Frame frame;std::uint64_t sequence=0,tick=0;
        check(!reader.read(&source,100,frame,sequence,tick)&&io.readOpens==0&&io.reads==0,"R3 foreign same-root XUSB, ambiguous alternates, or revoked live slot never open GENERIC_READ");assertReturned(reader.port());
        const char* expectedStage=rejection==0?"no-current-game-interface":rejection==1?"current-game-interface-ambiguous":"slot-root-unproven";
        check(lastBindReceipt().at("stage")==expectedStage,"R3 denied alternate reports its exact rejection stage");
        std::cout<<json{{"case","R3-alternate-denied"},{"fixtureRevision",fixtureRevision},{"reason",rejection==0?"different-XUSB":rejection==1?"ambiguous":"slot-revoked"},{"readOpens",io.readOpens},{"metadataProbes",io.probeOpens}}.dump()<<'\n';
    }
    for(unsigned failure=0;failure<4;++failure){reset();prepareTopology(source);nodeById(12)->present=false;nodeById(13)->present=true;
        if(failure==0)io.topology.locateResult=CR_NO_SUCH_DEVNODE;
        if(failure==1)io.topology.childResult=CR_FAILURE;
        if(failure==2)io.topology.siblingResult=CR_FAILURE;
        if(failure==3)io.topology.listResult=CR_BUFFER_SMALL;
        Reader reader;Frame frame;std::uint64_t sequence=0,tick=0;
        check(!reader.read(&source,100,frame,sequence,tick)&&io.readOpens==0,"R3 unavailable or incomplete CM inventory fails closed before read access");assertReturned(reader.port());
        const char* stage=failure==0?"root-unavailable":failure==3?"current-interface-list-unavailable":"current-device-tree-unavailable";
        check(lastBindReceipt().at("stage")==stage&&lastBindReceipt().at("configRet")!=CR_SUCCESS,"R3 CM failure receipt retains actual failure stage and CONFIGRET");
        std::cout<<json{{"case","R3-CM-inventory-failure"},{"fixtureRevision",fixtureRevision},{"stage",lastBindReceipt().at("stage")},{"configRet",lastBindReceipt().at("configRet")},{"readOpens",io.readOpens}}.dump()<<'\n';
    }
    for(const auto fault:{Fault::Attributes,Fault::Preparsed,Fault::Caps}){reset();prepareTopology(source);nodeById(12)->present=false;nodeById(13)->present=true;nodeById(13)->metadataFault=fault;
        Reader reader;Frame frame;std::uint64_t sequence=0,tick=0;
        check(!reader.read(&source,100,frame,sequence,tick)&&io.readOpens==0&&io.probeOpens==1,"R3 unknown metadata probe cannot authorize read access");assertReturned(reader.port());
        check(lastBindReceipt().at("stage")=="current-interface-probe-unavailable","R3 failed zero-access metadata probe reports explicit unavailable stage");
    }
    for(unsigned limit=0;limit<2;++limit){reset();prepareTopology(source);nodeById(12)->present=false;nodeById(13)->present=true;
        const unsigned added=limit==0?33:17;
        for(unsigned index=0;index<added;++index){const auto suffix=std::to_wstring(index);io.topology.nodes.push_back({static_cast<DEVINST>(100+index),10,21,L"HID\\LIMIT\\"+suffix,limit==0?L"":L"\\\\?\\hid#limit#"+suffix,true});}
        Reader reader;Frame frame;std::uint64_t sequence=0,tick=0;
        check(!reader.read(&source,100,frame,sequence,tick)&&io.readOpens==0,"R3 bounded node or interface inventory refuses oversized subtree before read access");assertReturned(reader.port());
        check(lastBindReceipt().at("stage")=="current-inventory-limit","R3 inventory cap reports explicit limit stage");
    }
    reset();prepareTopology(source);nodeById(12)->present=false;nodeById(13)->present=true;
    io.topology.nodes.push_back({14,11,11,L"HID\\VID_045E&PID_028E&IG_01\\BAD-CAPS",L"\\\\?\\hid#vid_045e&pid_028e&ig_01#badcaps#{guid}",true,Fault::Usage});
    {
        Reader reader;Frame frame;std::uint64_t sequence=0,tick=0;
        check(!reader.read(&source,100,frame,sequence,tick)&&reader.port().pending()&&io.readPaths==std::vector<std::wstring>{nodeById(13)->path},"R3 invalid metadata alternate cannot create false ambiguity or gain read access");
        complete(false);check(reader.read(&source,110,frame,sequence,tick)&&!frame.pad.wButtons,"R3 valid unique alternate still delivers genuine neutral");
        check(!reader.retire(),"R3 alternate caps case retains pending cancellation");complete(false,false,0);check(reader.retire(),"R3 alternate caps case returns resources after terminal cancellation");assertReturned(reader.port());
    }
}
#endif
namespace retirementWiring {
namespace ymccCommonHid {
static ::ymcc::commonhid::Lane lane;
[[maybe_unused]] static std::uint64_t dispatchGeneration=0;
static std::atomic<bool> uiRetirementPending{false};
namespace isolationDirect {
static ::ymcc::commonhid::Lane lane;
static ::ymcc::isolationhid::Reader<Port> reader;
static ::ymcc::isolationhid::Key key;
static bool haveKey=false;
static std::uint64_t reportSequence=0;
static std::atomic<bool> backgroundRetirementPending{false};
#include YMCC_ISOLATION_HID_RETIRE_INCLUDE
}
}
namespace ymccBackgroundUi {
static ::ymcc::backgroundui::Lane lane;
}
static std::atomic<bool> g_inputReleaseRequired{false};
static bool g_gamepadAxisNeutralAdmissionRequired=false;
#include YMCC_ISOLATION_HID_HANDOFF_INCLUDE
static void reset() {
    ymccCommonHid::lane.clear();ymccCommonHid::isolationDirect::lane.clear();ymccBackgroundUi::lane.clear();
    ymccCommonHid::uiRetirementPending.store(false);ymccCommonHid::isolationDirect::backgroundRetirementPending.store(false);
    g_inputReleaseRequired.store(false);g_gamepadAxisNeutralAdmissionRequired=false;
}
}
static void checkIdleWithdrawal(){
    namespace wiring=retirementWiring;namespace direct=wiring::ymccCommonHid::isolationDirect;
    reset();wiring::reset();
    const auto source=key();
    ::ymcc::controllerhid::Frame frame;std::uint64_t sequence=0,tick=0;
    check(!direct::reader.read(&source,100,frame,sequence,tick)&&io.pending,"idle test starts with one real production Port operation");
    direct::haveKey=true;direct::key=source;direct::withdraw();
    check(!direct::haveKey&&!direct::reader.port().returned()&&io.cancels==1,"withdrawing clears the key but retains the pending cancellation");
    for(unsigned i=0;i<128;++i)direct::withdraw();
    check(io.pending&&io.cancels==1&&io.completions==0&&io.parses==0,"waiting withdrawal does not replay cancellation or parse stale samples");
    io.closeFailures=3;complete(true);
    direct::withdraw();
    check(io.closeFailures==1&&!direct::reader.port().returned()&&io.completions==1&&io.parses==0,"terminal report is discarded and a failed close remains debt");
    io.freeFailures=1;
    direct::withdraw();
    check(io.closeFailures==0&&io.prep&&!io.device&&!io.event&&!direct::reader.port().returned(),"metadata failure remains debt after both handles return");
    direct::withdraw();assertReturned(direct::reader.port());
    const auto reads=io.reads,closes=io.closes,frees=io.frees;
    for(unsigned i=0;i<128;++i)direct::withdraw();
    check(io.reads==reads&&io.closes==closes&&io.frees==frees&&io.cancels==1,"empty withdrawal never reopens, cancels, or returns resources again");
    check(!direct::reader.read(&source,200,frame,sequence,tick)&&io.reads==reads+1,"fresh ownership can bind after retirement ends");
    complete(false);check(direct::reader.read(&source,210,frame,sequence,tick)&&sequence&&tick==210&&!frame.pad.wButtons,"rebound first report can be neutral");
    direct::withdraw();complete(false,false,0);direct::withdraw();assertReturned(direct::reader.port());
}
static void checkPort(){
    using Reader=::ymcc::isolationhid::Reader<Port>;using Frame=::ymcc::controllerhid::Frame;
    const auto source=key();
    reset();{
        Reader reader;Frame frame;std::uint64_t sequence=0,tick=0;
        check(!reader.read(&source,100,frame,sequence,tick)&&reader.port().pending(),"actual Port starts one asynchronous read without inventing a report");
#if defined(YMCC_ISOLATION_HID_PORT_R3)
        check(io.calls==std::vector<std::string>{"interface","same-xusb","verify","open"}&&io.path==source.preferredPath&&io.verifiedRoot==W2U(source.root),"R3 exact live interface then same-XUSB and instance/root proof precede fake CreateFile");
#else
        check(io.calls==std::vector<std::string>{"same-xusb","interface","verify","open"}&&io.path==source.preferredPath&&io.verifiedRoot==W2U(source.root),"exact interface resolution and instance/root proof precede fake CreateFile");
#endif
        auto* stable=&reader.port().session.ov;auto* buffer=reader.port().session.buf.data();const auto event=reader.port().session.ovEvent;
        for(unsigned index=0;index<3;++index)check(!reader.read(&source,110+index,frame,sequence,tick)&&io.reads==1&&&reader.port().session.ov==stable&&reader.port().session.buf.data()==buffer&&reader.port().session.ovEvent==event,"pending actual Port never repeats begin or moves its operation storage");
        complete(true);check(reader.read(&source,120,frame,sequence,tick)&&frame.pad.wButtons==XINPUT_GAMEPAD_A&&frame.completeBasic&&!frame.independentTriggers&&sequence==1,"actual Port parser and Reader deliver a real DOWN");
        const auto reportSequence=sequence,reportTick=tick;
        check(reader.read(&source,130,frame,sequence,tick)&&sequence==reportSequence&&tick==reportTick&&io.parses==1&&io.reads==2,"actual Port held cache is not another completion");
        complete(false);check(reader.read(&source,140,frame,sequence,tick)&&!frame.pad.wButtons&&!frame.pad.sThumbLX&&sequence==reportSequence+1&&io.parses==2,"actual Port parser and Reader deliver real neutral UP");
        auto replacement=source;++replacement.identity;
        check(!reader.read(&replacement,150,frame,sequence,tick)&&io.cancels==1&&io.opens==1&&!reader.port().canBind(),"generation change cancels and forbids rebind while actual operation is nonterminal");
        io.tick=5000;check(!reader.read(&replacement,5000,frame,sequence,tick)&&io.opens==1&&io.closes==0&&io.prep,"cancel age is not resource-return proof");
        complete(true);const auto oldParses=io.parses;
        check(!reader.read(&replacement,5010,frame,sequence,tick)&&io.opens==2&&io.parses==oldParses&&reader.port().pending(),"late cancelled DOWN is discarded before new exact-key bind");
        complete(false);check(reader.read(&replacement,5020,frame,sequence,tick)&&!frame.pad.wButtons&&sequence==3,"replacement delivers only its own completed report");
        check(!reader.retire()&&io.cancels==2,"actual Port exit retains unfinished cancellation");complete(true,false,0);check(reader.retire(),"terminal aborted read lets actual lifecycle finish retirement");assertReturned(reader.port());
    }
    const std::array failures{Fault::Open,Fault::Event,Fault::Attributes,Fault::Preparsed,Fault::Caps,Fault::Buttons,Fault::ButtonCount,Fault::Values,Fault::ValueCount,Fault::Usage,Fault::ReportBytes,Fault::ExtraValue,Fault::AxisRange,Fault::DataCapacity,Fault::Reset,Fault::Begin};
    for(const auto fault:failures){reset(fault);Reader reader;Frame frame;std::uint64_t sequence=0,tick=0;check(!reader.read(&source,100,frame,sequence,tick),"production Port bind or begin API/descriptor failure returns no report");check(io.parses==0,"failed bind and begin never invoke report decoding");assertReturned(reader.port());}
    for(unsigned rejection=0;rejection<3;++rejection){reset();io.sourceMatches=rejection!=0;io.interfaceKnown=rejection!=1;io.rootMatches=rejection!=2;Reader reader;Frame frame;std::uint64_t sequence=0,tick=0;check(!reader.read(&source,100,frame,sequence,tick)&&io.opens==0,"unproven exact source/interface/root cannot reach even fake CreateFile");assertReturned(reader.port());}
    for(const auto fault:{Fault::Parse,Fault::MissingAxis}){reset();Reader reader;Frame frame;std::uint64_t sequence=0,tick=0;reader.read(&source,100,frame,sequence,tick);io.fault=fault;complete(true);check(!reader.read(&source,110,frame,sequence,tick)&&io.parses==1,"parse failure or incomplete report rejects actual completed DOWN");assertReturned(reader.port());}
    reset();{
        Reader reader;Frame frame;std::uint64_t sequence=0,tick=0;reader.read(&source,100,frame,sequence,tick);complete(true,true,14);check(!reader.read(&source,110,frame,sequence,tick)&&io.parses==0,"short actual completion is rejected before HID parser");assertReturned(reader.port());
    }
    reset();retirementWiring::reset();{
        namespace wiring=retirementWiring;namespace direct=wiring::ymccCommonHid::isolationDirect;
        Reader reader;Frame frame;std::uint64_t sequence=0,tick=0;reader.read(&source,100,frame,sequence,tick);complete(true);
        check(reader.read(&source,110,frame,sequence,tick)&&frame.pad.wButtons==XINPUT_GAMEPAD_A,"UP-rearm failure case first delivers actual DOWN");
        const ::ymcc::commonhid::Epoch epoch{source.power,source.topology,source.identity,source.occupant,source.slot};
        ::ymcc::commonhid::Sample sample{};XINPUT_GAMEPAD neutral{};
        wiring::ymccCommonHid::lane.observe(epoch,{frame.pad,30,105,false,true,32768,false});
        wiring::ymccBackgroundUi::lane.observe({source.power,source.topology,source.identity},frame.pad);
        check(wiring::ymccCommonHid::lane.read(epoch,true,neutral,sample)&&sample.pad.wButtons==XINPUT_GAMEPAD_A,"UP failure combination starts with actual selected same-epoch Raw held DOWN");
        direct::lane.observe(epoch,{frame.pad,31,110,false,true,32768,true});
        check(direct::lane.read(epoch,true,neutral,sample,false)&&sample.isolationSharedRead,"UP failure combination starts with selected direct DOWN");
        complete(false);io.fault=Fault::Begin;const auto downSequence=sequence;
        check(reader.read(&source,120,frame,sequence,tick)&&io.parses==2&&sequence==downSequence+1&&tick==120&&!frame.pad.wButtons,"completed real UP survives successor begin failure exactly once");assertReturned(reader.port());
        direct::lane.observe(epoch,{frame.pad,32,tick,false,true,32768,true});
        check(direct::lane.read(epoch,true,neutral,sample,false)&&!sample.pad.wButtons&&sample.isolationSharedRead,"completed real UP reaches actual direct Lane ahead of old Raw DOWN");
        check(!reader.read(&source,121,frame,sequence,tick)&&sequence==downSequence+1&&io.reads==3,"failed successor clears internal completed-frame cache immediately");
        direct::retireSample();
        check(!direct::lane.hasSample()&&!wiring::ymccCommonHid::lane.hasSample(),"actual retirement clears direct and old Raw samples");
        check(wiring::ymccCommonHid::uiRetirementPending.load()&&direct::backgroundRetirementPending.load(),"actual retirement publishes both UI handoff notifications");
        check(wiring::ymccBackgroundUi::lane.hasSample()&&!wiring::g_inputReleaseRequired.load()&&!wiring::g_gamepadAxisNeutralAdmissionRequired,"BUS-side retirement leaves UI-only cache and UI barriers untouched");
        wiring::commonControllerHidUiHandoff();
        check(!wiring::ymccBackgroundUi::lane.hasSample()&&wiring::g_inputReleaseRequired.load()&&wiring::g_gamepadAxisNeutralAdmissionRequired,"actual UI handoff clears old Background DOWN and raises neutral release barriers");
        check(!wiring::ymccCommonHid::uiRetirementPending.load()&&!direct::backgroundRetirementPending.load(),"actual UI handoff consumes retirement notifications once");
        check(!(direct::lane.read(epoch,true,neutral,sample,false)||wiring::ymccCommonHid::lane.read(epoch,true,neutral,sample)),"retired actual Lanes cannot fall back to old Raw DOWN");
        check(!reader.read(&source,200,frame,sequence,tick)&&io.opens==1,"last completed UP does not bypass original same-key retry delay");
        io.fault=Fault::None;check(!reader.read(&source,350,frame,sequence,tick)&&io.opens==2&&reader.port().pending()&&sequence==downSequence+1,"same-key rebind starts pending without resurrecting UP or DOWN cache");
        complete(true);check(reader.read(&source,360,frame,sequence,tick)&&frame.pad.wButtons==XINPUT_GAMEPAD_A&&sequence==downSequence+2,"rebound actual Port delivers only a new genuine report");
        check(!reader.retire(),"rebound pending operation retains retirement debt");complete(false,false,0);check(reader.retire(),"rebound terminal cancellation returns resources");assertReturned(reader.port());
        std::cout<<json{{"case","completed-UP-next-begin-failure-with-old-Raw"},{"decodedUpDeliveredOnce",true},{"rebindPendingHasNoCache",true},{"realRetirementAndUiHandoffExecuted",true},{"oldRawReplayBlocked",true},{"runtimeObserveExecuted",false}}.dump()<<'\n';
    }
    for(const auto fault:{Fault::MetadataAllocation,Fault::BufferAllocation}){reset(fault);
        Reader reader;Frame frame;std::uint64_t sequence=0,tick=0;bool caught=false,delivered=false;
        try{delivered=reader.read(&source,100,frame,sequence,tick);}catch(...){caught=true;}
        check(!caught&&!delivered&&reader.port().lastError==ERROR_NOT_ENOUGH_MEMORY,"actual Port bind catches allocation failure and returns false with out-of-memory status");assertReturned(reader.port());
        check(!reader.port().bound()&&reader.port().canBind()&&!reader.port().session.closing,"allocation failure leaves no partial bind or nonterminal resource debt");
        io.fault=Fault::None;check(!reader.read(&source,200,frame,sequence,tick)&&io.opens==1,"actual bind exception recovery retains original bounded retry delay");
        check(!reader.read(&source,350,frame,sequence,tick)&&io.opens==2&&reader.port().pending(),"actual production catch permits same-key retry after resource return");
        complete(false);check(reader.read(&source,360,frame,sequence,tick)&&!frame.pad.wButtons&&sequence==1,"allocation recovery delivers only a genuine newly completed neutral report");
        check(!reader.retire(),"allocation recovery still retains unfinished cancellation");complete(false,false,0);check(reader.retire(),"allocation recovery retires only after terminal cancellation");assertReturned(reader.port());
        std::cout<<json{{"case",fault==Fault::MetadataAllocation?"metadata-push-back-bad-alloc":"report-buffer-assign-bad-alloc"},{"exceptionPropagated",caught},{"resourcesReturned",true},{"sameKeyRetryRecovered",true},{"globalAllocationFault",false},{"productionCatchExecuted",true}}.dump()<<'\n';
    }
    reset();io.synchronous=true;{
        Reader reader;Frame frame;std::uint64_t sequence=0,tick=0;
        check(reader.read(&source,100,frame,sequence,tick)&&!frame.pad.wButtons&&sequence==1&&tick==100,
            "actual Port delivers a synchronous first report without waiting for the next evaluation");
        check(io.reads==2&&io.completions==1&&reader.port().ready(),"synchronous successor is armed but not consumed in the first evaluation");
        check(reader.read(&source,110,frame,sequence,tick)&&sequence==2&&io.reads==3&&io.completions==2,
            "each evaluation consumes at most one real report");
        check(reader.retire(),"already-terminal successor is reaped during retirement");assertReturned(reader.port());
    }
    reset();retirementWiring::reset();{
        namespace wiring=retirementWiring;namespace direct=wiring::ymccCommonHid::isolationDirect;
        const ::ymcc::commonhid::Epoch epoch{source.power,source.topology,source.identity,source.occupant,source.slot};
        XINPUT_GAMEPAD down{},neutral{};down.wButtons=XINPUT_GAMEPAD_A;::ymcc::commonhid::Sample sample{};
        wiring::ymccCommonHid::lane.observe(epoch,{down,40,100,false,true,32768,false});
        wiring::ymccBackgroundUi::lane.observe({source.power,source.topology,source.identity},down);
        direct::haveKey=true;direct::key=source;direct::reportSequence=40;direct::withdraw();
        check(wiring::ymccCommonHid::lane.hasSample()&&wiring::ymccBackgroundUi::lane.hasSample(),"never-direct withdrawal preserves original Raw and Background caches");
        check(!wiring::ymccCommonHid::uiRetirementPending.load()&&!direct::backgroundRetirementPending.load(),"never-direct withdrawal emits no UI retirement notification");
        check(!direct::haveKey&&direct::key==::ymcc::isolationhid::Key{}&&!direct::reportSequence,"actual withdrawal resets direct session identity and sequence");
        wiring::commonControllerHidUiHandoff();
        check(wiring::ymccBackgroundUi::lane.hasSample()&&!wiring::g_inputReleaseRequired.load()&&!wiring::g_gamepadAxisNeutralAdmissionRequired,"never-direct UI handoff leaves non-FSE original behavior unchanged");
        Frame frame;std::uint64_t sequence=0,tick=0;
        check(!direct::reader.read(&source,100,frame,sequence,tick)&&direct::reader.port().pending(),"withdrawal case uses actual Port and Reader pending operation");
        direct::lane.observe(epoch,{neutral,41,110,false,true,32768,true});
        check(direct::lane.hasSample()&&!direct::lane.selected(),"retirement gate case has a real neutral sample before source selection");
        direct::withdraw();
        check(!wiring::ymccCommonHid::lane.hasSample()&&!direct::lane.hasSample()&&wiring::ymccBackgroundUi::lane.hasSample(),"unselected direct sample withdrawal clears Raw but defers Background to UI");
        check(direct::backgroundRetirementPending.load()&&wiring::ymccCommonHid::uiRetirementPending.load()&&io.cancels==1&&!direct::reader.port().canBind(),"withdrawal publishes UI facts and retains nonterminal reader debt");
        wiring::commonControllerHidUiHandoff();
        check(!wiring::ymccBackgroundUi::lane.hasSample()&&wiring::g_inputReleaseRequired.load()&&wiring::g_gamepadAxisNeutralAdmissionRequired,"UI owns actual Background clear even for unselected neutral direct sample");
        wiring::ymccCommonHid::lane.observe(epoch,{down,42,120,false,true,32768,false});
        wiring::ymccBackgroundUi::lane.observe({source.power,source.topology,source.identity},down);
        wiring::g_inputReleaseRequired.store(false);wiring::g_gamepadAxisNeutralAdmissionRequired=false;
        direct::retireSample();wiring::commonControllerHidUiHandoff();
        check(wiring::ymccCommonHid::lane.read(epoch,true,neutral,sample)&&sample.sequence==42&&wiring::ymccBackgroundUi::lane.hasSample(),"idempotent retirement cannot clear later Raw or Background samples without new direct ownership");
        check(!wiring::g_inputReleaseRequired.load()&&!wiring::g_gamepadAxisNeutralAdmissionRequired,"idempotent retirement does not replay consumed UI barriers");
        complete(true);check(direct::reader.retire()&&io.parses==0,"late cancelled withdrawal DOWN is discarded without decoder use");assertReturned(direct::reader.port());
        std::cout<<json{{"case","actual-retireSample-withdraw-ui-handoff"},{"neverDirectPreserved",true},{"unselectedDirectRetiresRaw",true},{"busDidNotClearUiCache",true},{"uiHandoffClearedBackground",true},{"idempotent",true}}.dump()<<'\n';
    }
}
}
#endif
static void checkCommonHidLane(){
    using ymcc::commonhid::Epoch;using ymcc::commonhid::Lane;using ymcc::commonhid::Sample;
    const Epoch epoch{1,2,3,4,0};
    XINPUT_GAMEPAD neutral{},native{};native.wButtons=XINPUT_GAMEPAD_B;native.bLeftTrigger=37;native.bRightTrigger=91;
    Sample observed{},rawNeutral{{},1,100,false,true,32000,false};
    Lane raw;
    check(!raw.read(epoch,true,neutral,observed,false)&&!raw.selected(),"forced selection cannot invent a sample");
    raw.observe(epoch,rawNeutral);
    check(!raw.read(epoch,true,neutral,observed)&&raw.hasSample()&&!raw.selected(),"default Raw neutral still waits for active disagreement");
    check(!raw.read(epoch,true,native,observed,true)&&!raw.selected(),"explicit Raw disagreement gate also rejects neutral despite active native input");
    auto rawDown=rawNeutral;rawDown.pad.wButtons=XINPUT_GAMEPAD_A;rawDown.sequence=2;rawDown.observedTick=110;
    raw.observe(epoch,rawDown);
    check(!raw.read(epoch,true,native,observed)&&!raw.selected(),"default Raw active input still waits while native input is active");
    check(!raw.read(epoch,true,native,observed,true)&&!raw.selected(),"explicit true does not bypass original active disagreement");
    XINPUT_GAMEPAD triggerNative{};triggerNative.bLeftTrigger=37;triggerNative.bRightTrigger=91;
    check(raw.read(epoch,true,triggerNative,observed)&&raw.selected()&&observed.pad.wButtons==XINPUT_GAMEPAD_A,"default Raw selects only after original active disagreement");
    check(!observed.isolationSharedRead&&observed.pad.bLeftTrigger==37&&observed.pad.bRightTrigger==91,"default partial Raw preserves native triggers and its Raw transport identity");
    auto rawUp=rawNeutral;rawUp.sequence=3;rawUp.observedTick=120;raw.observe(epoch,rawUp);
    check(raw.read(epoch,true,triggerNative,observed)&&!observed.pad.wButtons&&observed.sequence==3,"selected default Raw still delivers a real neutral release");
    Sample directNeutral{{},10,200,false,true,31000,true};
    directNeutral.pad.bLeftTrigger=201;directNeutral.pad.bRightTrigger=202;
    Lane direct;direct.observe(epoch,directNeutral);
    check(direct.read(epoch,true,native,observed,false)&&direct.selected()&&!observed.pad.wButtons&&!observed.pad.sThumbLX,"exact direct first neutral is authoritative even against active native input");
    check(observed.isolationSharedRead&&observed.sequence==10&&observed.observedTick==200&&observed.completeBasic&&observed.combinedTriggerRaw==31000,"direct authority preserves actual report and transport metadata");
    check(observed.pad.bLeftTrigger==37&&observed.pad.bRightTrigger==91,"partial direct combined trigger data cannot replace independent native triggers");
    check(direct.read(epoch,true,neutral,observed,false)&&observed.sequence==10&&observed.observedTick==200&&!observed.pad.bLeftTrigger&&!observed.pad.bRightTrigger,"held direct report neither becomes new nor holds obsolete native trigger values");
    auto oldRawDown=rawDown;oldRawDown.sequence=20;oldRawDown.observedTick=300;
    Lane staleRaw;staleRaw.observe(epoch,oldRawDown);
    check(staleRaw.read(epoch,true,neutral,observed)&&observed.pad.wButtons==XINPUT_GAMEPAD_A&&!observed.isolationSharedRead,"same-epoch old Raw held DOWN is actually selected before arbitration");
    auto freshDirectUp=directNeutral;freshDirectUp.sequence=21;freshDirectUp.observedTick=310;
    Lane authoritative;authoritative.observe(epoch,freshDirectUp);unsigned rawReads=0;
    const bool used=authoritative.read(epoch,true,neutral,observed,false)||[&]{++rawReads;return staleRaw.read(epoch,true,neutral,observed);}();
    check(used&&!observed.pad.wButtons&&observed.sequence==21&&observed.isolationSharedRead,"first completed direct UP wins over old Raw DOWN without relabeling it Raw");
    check(rawReads==0&&staleRaw.selected(),"authoritative direct short-circuits old Raw without claiming Raw delivered its UP");
    auto olderDirect=freshDirectUp;olderDirect.sequence=20;olderDirect.pad.wButtons=XINPUT_GAMEPAD_A;authoritative.observe(epoch,olderDirect);
    check(authoritative.read(epoch,true,neutral,observed,false)&&observed.sequence==21&&!observed.pad.wButtons,"older direct sample cannot resurrect a held DOWN");
    Lane independent;auto independentNeutral=directNeutral;independentNeutral.independentTriggers=true;independentNeutral.pad.bLeftTrigger=0;independentNeutral.pad.bRightTrigger=0;
    independent.observe(epoch,independentNeutral);
    check(independent.read(epoch,true,native,observed,false)&&!observed.pad.bLeftTrigger&&!observed.pad.bRightTrigger,"real independent direct trigger UP overrides active native triggers");
    auto independentDown=independentNeutral;independentDown.sequence=11;independentDown.observedTick=210;independentDown.pad.bLeftTrigger=123;independentDown.pad.bRightTrigger=234;
    independent.observe(epoch,independentDown);
    check(independent.read(epoch,true,neutral,observed,false)&&observed.pad.bLeftTrigger==123&&observed.pad.bRightTrigger==234,"real independent direct trigger DOWN is preserved exactly");
    Lane triggerOnlyRaw;auto rawTrigger=independentDown;rawTrigger.isolationSharedRead=false;triggerOnlyRaw.observe(epoch,rawTrigger);
    check(!triggerOnlyRaw.read(epoch,true,neutral,observed)&&!triggerOnlyRaw.selected(),"default Raw trigger-only input does not bypass the original basic disagreement gate");
    rawTrigger.pad.wButtons=XINPUT_GAMEPAD_A;++rawTrigger.sequence;triggerOnlyRaw.observe(epoch,rawTrigger);
    check(triggerOnlyRaw.read(epoch,true,neutral,observed,true)&&observed.pad.bLeftTrigger==123&&observed.pad.bRightTrigger==234&&!observed.isolationSharedRead,"explicit original Raw admission preserves proven independent triggers");
    Lane denied;denied.observe(epoch,directNeutral);
    check(!denied.read(epoch,false,neutral,observed,false)&&!denied.hasSample()&&!denied.selected(),"direct authority never bypasses source eligibility and retires its held sample");
    check(!denied.read(epoch,true,neutral,observed,false),"a later eligible read cannot revive a retired direct sample");
    Lane replaced;replaced.observe(epoch,directNeutral);auto changed=epoch;++changed.identity;
    check(!replaced.read(changed,true,neutral,observed,false)&&!replaced.hasSample(),"direct authority cannot cross a source epoch boundary");
    check(!replaced.read(epoch,true,neutral,observed,false),"returning to an old epoch cannot revive the retired direct sample");
    for(const bool omitSequence:{true,false}){
        Lane invalid;auto invalidSample=directNeutral;if(omitSequence)invalidSample.sequence=0;else invalidSample.observedTick=0;invalid.observe(epoch,invalidSample);
        check(!invalid.read(epoch,true,neutral,observed,false)&&!invalid.hasSample(),"direct authority requires a real report sequence and observation stamp");
    }
}
struct IsolationFakePort {
    using Key=ymcc::isolationhid::Key;
    using Frame=ymcc::controllerhid::Frame;
    using ReadResult=ymcc::isolationhid::ReadResult;
    bool bindAllowed=true,beginAllowed=true,serviceOnClose=false;
    bool boundState=false,pendingState=false,closingState=false;
    unsigned bindCalls=0,beginCalls=0,pollCalls=0,cancelCalls=0;
    unsigned deliveredFrames=0,discardedFrames=0;
    void (*duringBegin)(IsolationFakePort&)=nullptr;
    void (*duringPoll)()=nullptr;
    std::vector<Key> bindKeys;
    ReadResult completion=ReadResult::Waiting;
    Frame incoming{};
    bool bound()const{return boundState;}
    bool pending()const{return pendingState;}
    bool canBind()const{return !boundState&&!pendingState&&!closingState;}
    bool returned()const{return !boundState&&!pendingState&&!closingState;}
    bool bind(const Key& key,unsigned){
        ++bindCalls;bindKeys.push_back(key);
        if(!canBind())throw std::runtime_error("FakePort cannot bind before resource return");
        boundState=bindAllowed;return boundState;
    }
    bool begin(){
        ++beginCalls;
        if(!boundState||pendingState||closingState)throw std::runtime_error("FakePort duplicate or retired begin");
        if(!beginAllowed)return false;
        pendingState=true;
        if(auto callback=std::exchange(duringBegin,nullptr))callback(*this);
        return true;
    }
    void complete(const Frame& frame){
        if(!pendingState||completion!=ReadResult::Waiting)throw std::runtime_error("FakePort completion without one pending read");
        incoming=frame;completion=ReadResult::Frame;
    }
    void fail(){
        if(!pendingState||completion!=ReadResult::Waiting)throw std::runtime_error("FakePort failure without one pending read");
        completion=ReadResult::Failed;
    }
    ReadResult poll(Frame& frame){
        ++pollCalls;
        if(auto callback=std::exchange(duringPoll,nullptr))callback();
        if(closingState)throw std::runtime_error("FakePort polled a closing read");
        if(!pendingState||completion==ReadResult::Waiting)return ReadResult::Waiting;
        const auto result=completion;
        if(result==ReadResult::Frame){frame=incoming;++deliveredFrames;}
        pendingState=false;completion=ReadResult::Waiting;incoming={};return result;
    }
    unsigned readCancelRequests=0;
    ymcc::isolationhid::DrainResult discardPending(bool requestCancel){
        using Result=ymcc::isolationhid::DrainResult;
        if(completion==ReadResult::Waiting){
            if(requestCancel)++readCancelRequests;
            return Result::Waiting;
        }
        if(completion==ReadResult::Frame)++discardedFrames;
        pendingState=false;completion=ReadResult::Waiting;incoming={};
        return Result::Drained;
    }
    void close(){
        boundState=false;
        if(pendingState){if(!closingState)++cancelCalls;closingState=true;}
        else{closingState=false;completion=ReadResult::Waiting;incoming={};}
        if(serviceOnClose)serviceClosing(); // Production Port::close services pending completions here.
    }
    void serviceClosing(){
        if(!closingState||completion==ReadResult::Waiting)return;
        if(completion==ReadResult::Frame)++discardedFrames;
        pendingState=closingState=false;completion=ReadResult::Waiting;incoming={};
    }
};
static ymcc::controllerhid::Frame isolationFrame(WORD buttons){
    ymcc::controllerhid::Frame frame;frame.pad.wButtons=buttons;frame.completeBasic=true;return frame;
}
#if defined(YMCC_ISOLATION_HID_OBSERVE_INCLUDE)
namespace pendingIsolationReader {
using namespace ymcc::isolationhid;
using Epoch=ymcc::commonhid::Epoch;
static std::atomic<std::shared_ptr<const Permit>> g_controllerIsolationHidPermit;
static std::atomic<bool> g_controllerFrontendIsolationEnabled{true},g_msiNativeForegroundObserverActive{true},
    g_inputReady{true},g_msiNativeForegroundPowerHold{false},g_inputCaptureStop{false},
    g_msiNativeForegroundVirtualYieldPending{false};
static std::atomic<std::uint64_t> g_msiNativeForegroundEdge{2},g_sharedPowerSuspendSerial{7};
static std::atomic<std::uint64_t> g_win5WakeReaderHost{0},g_win5WakeReaderDemand{0},
    g_wakeKeptTargetGeneration{0},g_wakeKeptTargetSuspendSerial{0},g_inputHostVirtualIntentRevision{4};
static std::atomic<unsigned> g_inputHostVirtualIntentWriters{0};
static ymcc::inputHost::VirtualRecoveryIntent g_inputHostRecoveryIntent;
static std::atomic<bool> g_inputHostPowerAdmissionRevoked{false};
static std::uint64_t fixtureHost=9;
static bool fixtureFse=true,externalPriority=false,returningPhysical=false;
static std::mutex g_hidHidePhysicalIdentityMx;
static struct {bool resolved=true;unsigned vendorId=0x045e,productId=0x028e;
    std::string baseContainerDeviceInstanceId="root",sourcePath="preferred";} g_hidHidePhysicalIdentity;
static struct {bool virtualTargetEnabled=false,enabled=true;} g_realStickTest;
static ymcc::sleeppower::Dispatch g_sleepPowerDispatch;
static std::atomic<bool> g_hardwareWriteGate{true};
static struct {bool isolated=false;} g_aiFanMockSession;
static bool virtualPriority=false,uiOwned=true;
static std::uint64_t topology=3;
static ULONGLONG clockTick=100;
static ULONGLONG fixtureTick(){return clockTick;}
static void beginQuery(){
    if(!g_sleepPowerDispatch.callback(PBT_APMQUERYSUSPEND,++clockTick,[](const auto&){return true;}))
        throw std::runtime_error("fixture suspend callback not posted");
}
static void cancelQuery(){
    const auto receipt=g_sleepPowerDispatch.window(PBT_APMQUERYSUSPENDFAILED,++clockTick);
    if(!receipt)throw std::runtime_error("fixture query failure not dispatched");
    g_sleepPowerDispatch.complete(receipt,clockTick);
}
static void coalesceQuery(){beginQuery();cancelQuery();}
static bool msiNativeForegroundUiEligible(){return uiOwned;}
static bool msiNativeForegroundVirtualWorkHasPriority(){return virtualPriority;}
static bool inputHostExitFenceRaised(){return false;}
static std::string inputHostConfiguredPersona(){return g_realStickTest.virtualTargetEnabled?"steamdeck":"disabled";}
static bool hardwareWriteAllowed(){return g_hardwareWriteGate&&g_powerLifecycle==PowerLifecycle::Ready&&
    !g_aiFanMockSession.isolated&&!g_sleepPowerDispatch.pendingSuspend();}
namespace ymccBackgroundUi {
static bool fseActive(){return fixtureFse;}
using ::ymccBackgroundUi::lane;
using ::ymccBackgroundUi::physicalContext;
using ::ymccBackgroundUi::reportPower;
}
#if defined(YMCC_ISOLATION_HID_RAW_BATCH_INCLUDE)
static std::atomic<bool> g_externalPriorityVirtualSuspended{false};
static bool physicalReleaseWindowActive(){return returningPhysical;}
#include "common-eligibility.inc"
#else
static std::wstring fixtureSlot=L"slot";
static bool context(Epoch& epoch,std::wstring* path=nullptr){
    epoch={power,topology,4,5,0};
    if(path){
#if defined(YMCC_ISOLATION_HID_PERMIT_PORT)
        *path=::isolationPortTest::key().slotPath;
#else
        *path=fixtureSlot;
#endif
    }
    return true;
}
static bool eligible(){return fixtureFse && !externalPriority && !returningPhysical;}
#endif
static std::uint64_t inputHostEpochToken(){return fixtureHost;}
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& out){
    if(!hardwareWriteAllowed())return false;
    out.generation=power;out.suspendSerial=g_sharedPowerSuspendSerial.load();
    out.observedNotificationSequence=g_sleepPowerDispatch.observedSequence();
    out.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
    return true;
}
static std::atomic<std::uint64_t> g_rogFseReaderHost{0};
static std::uint64_t coldHost=0,coldDemand=0,coldPower=0,coldBoundary=0;
// Stub only the startup ownership publication; reader selection is production code.
static bool coldFseReaderCurrent(std::uint64_t generation,std::uint64_t& intent,std::uint64_t& host){
    host=coldHost;intent=coldDemand;
    return host && host==fixtureHost && intent && intent==g_inputHostRecoveryIntent.revision() &&
        generation==coldPower && generation==power && hardwareWriteAllowed() && !g_inputHostVirtualIntentWriters &&
        coldBoundary==g_sleepPowerDispatch.observedSleepBoundarySequence();
}
namespace ymccCommonHid {
static ymcc::commonhid::Lane lane;
#if defined(YMCC_ISOLATION_HID_PERMIT_PORT)
[[maybe_unused]] static std::uint64_t dispatchGeneration=0;
#endif
}
static bool uiEvaluation=true;
#if defined(YMCC_ISOLATION_HID_PERMIT_PORT)
static Reader<::isolationPortTest::Port> reader;
static std::atomic<bool> uiRetirementPending{false};
#else
static Reader<IsolationFakePort> reader;
#endif
static ymcc::commonhid::Lane lane;
static Key key;
static bool haveKey=false;
static std::uint64_t reportSequence=0,sequence=0;
#if !defined(YMCC_ISOLATION_HID_PERMIT_PORT)
static unsigned retiredSamples=0;
static void retireSample(){
    if(lane.hasSample()){
        ++retiredSamples;
        if(!key.wakeSuspend && !key.coldIntent)ymccCommonHid::lane.clear();
    }
    lane.clear();
}
#endif
#define GetTickCount64 fixtureTick
#include YMCC_ISOLATION_HID_OBSERVE_INCLUDE
#if defined(YMCC_ISOLATION_HID_PERMIT_PORT)
#undef GetTickCount64
#if defined(YMCC_ISOLATION_HID_RAW_BATCH_INCLUDE)
static Epoch seedActualIsolationSlot(const Key& source){
    g_axisCalibrationXinputKeys[0]=std::make_shared<const std::string>(W2U(source.slotPath));
    using namespace ymcc::input::identityRefresh;
    g_xinputFeedbackIdentity[0].observe({true,true,false,false,source.slotPath,Kind::Physical,3,3,1,1});
    Epoch slot;
    check(context(slot),"actual Common and Background context resolve the selected slot");
    return slot;
}
#endif
static void checkActualPermitPort(){
    namespace hw=::isolationPortTest;
    hw::reset();
    const auto source=hw::key();
    hw::prepareTopology(source);
#if defined(YMCC_ISOLATION_HID_RAW_BATCH_INCLUDE)
    const auto slot=seedActualIsolationSlot(source);
#else
    const Epoch slot{power,topology,4,5,0};
#endif
    const auto permit=std::make_shared<Permit>(Permit{power,g_msiNativeForegroundEdge.load(),source.root,source.preferredPath,g_sharedPowerSuspendSerial.load()});
    const auto tick=[&](bool ui=true){hw::io.tick=++clockTick;observe(ui,slot);};
    ymcc::commonhid::Sample out;
    const auto select=[&]{return lane.read(slot,sampleReadAllowed(true),{},out,false);};
    g_controllerIsolationHidPermit.store(permit);
    fixtureFse=false;tick();
    check(!select()&&!hw::io.readOpens&&!hw::io.reads,"ordinary foreground cannot open the special reader");
    fixtureFse=true;tick();
    check(!select()&&hw::io.pending&&hw::io.readOpens==1,"ordinary FSE permit waits for a report from the exact source");
    hw::complete(true);tick(false);
    check(!select()&&!hw::io.parses&&!hw::io.completions,"BUS does not consume a pending Port report");
    tick();check(select()&&out.pad.wButtons==XINPUT_GAMEPAD_A,"ordinary permitted DOWN comes from the actual decoder");
    hw::complete(false);tick();check(select()&&!out.pad.wButtons,"unchanged permit delivers real UP");
    hw::complete(true);tick();check(select()&&out.pad.wButtons==XINPUT_GAMEPAD_A,"second real DOWN establishes the late-selection counterexample");
    ymccCommonHid::lane.observe(slot,{out.pad,out.sequence,clockTick});
    const auto stale=hw::io.pending;
    const auto staleBuffer=hw::io.buffer;
    const auto staleReads=hw::io.reads,staleParses=hw::io.parses;
    g_controllerIsolationHidPermit.store(nullptr);
    check(!select()&&!lane.hasSample()&&!ymccCommonHid::lane.hasSample(),"late ordinary permit withdrawal retires direct and Raw DOWN");
    check(uiRetirementPending&&backgroundRetirementPending&&hw::io.cancels==1,"real retirement signals the UI and requests one cancellation");
    g_controllerIsolationHidPermit.store(std::make_shared<Permit>(*permit));
    clockTick+=1050;tick();tick(false);
    check(!select()&&hw::io.pending==stale&&hw::io.buffer==staleBuffer&&hw::io.reads==staleReads&&
        hw::io.readOpens==1&&hw::io.cancels==1&&!hw::io.closes&&reader.port().session.quarantined,
        "even after a drain notice a new permit cannot close or reuse the still-live I/O");
    hw::complete(true);tick();
    check(!select()&&hw::io.readOpens==2&&hw::io.pending&&hw::io.parses==staleParses,
        "terminal old DOWN is discarded before reopening on the new permit");
    hw::complete(false);tick();check(select()&&!out.pad.wButtons,"fresh new-permit UP can be adopted immediately");

    hw::complete(true);
    hw::io.afterCompletion=[] {
        const auto prior=g_controllerIsolationHidPermit.load();
        g_controllerIsolationHidPermit.store(std::make_shared<Permit>(*prior));
    };
    tick();
    check(!lane.hasSample()&&!haveKey&&hw::io.pending&&hw::io.cancels==2,
        "same-key replacement inside GetOverlappedResult prevents publishing the crossing frame");
    tick();check(!select()&&hw::io.readOpens==2,"the replacement cannot bind over the crossing read's successor");
    const auto crossingParses=hw::io.parses;
    hw::complete(true);tick();
    check(!select()&&hw::io.readOpens==3&&hw::io.parses==crossingParses,"replacement discards successor DOWN, then waits for fresh input");
    hw::complete(false);tick();check(select()&&!out.pad.wButtons,"replacement's first real UP reaches selection");
    g_controllerIsolationHidPermit.store(nullptr);tick(false);
    hw::complete(false,false,0);tick(false);
    hw::assertReturned(reader.port());
}
#if defined(YMCC_ISOLATION_HID_RAW_BATCH_INCLUDE)
#include YMCC_ISOLATION_HID_RAW_BATCH_INCLUDE
#endif
#else
#if defined(YMCC_ISOLATION_HID_RAW_FENCE_INCLUDE)
enum class YmccFamily {Other,Gpd};
static struct {YmccFamily family=YmccFamily::Gpd;std::string_view deviceClass="HandheldCompanion.Devices.GPDWin5";} g_machineIdentity;
static std::atomic<bool> g_inputHostMatchedSteamDeck{false};
static std::atomic<bool> g_inputHostRequestedPersonaMatchesBound{false};
namespace ymccCommonHid {
using Sample=ymcc::commonhid::Sample;
static std::uint64_t dispatchGeneration=0;
namespace isolationDirect {
static std::atomic<bool> backgroundRetirementPending{false};
using ::pendingIsolationReader::key;
using ::pendingIsolationReader::lane;
using ::pendingIsolationReader::coldScene;
using ::pendingIsolationReader::observe;
using ::pendingIsolationReader::withdraw;
using ::pendingIsolationReader::sampleReadAllowed;
}
}
#include YMCC_ISOLATION_HID_RAW_FENCE_INCLUDE
#if __has_include("rog-read.inc")
namespace ymccCommonHid {
struct CommonControllerHidRead {
    std::uint64_t sequence=0,observedTick=0;
    bool independentTriggers=false,completeBasic=false;
    std::uint32_t combinedTriggerRaw=0;
    bool isolationSharedRead=false;
    unsigned nativeStickMask=0;
    ymcc::sleeppower::SharedPowerV1 rawReportPower{};
    ymcc::commonhid::CombinedTriggerFallback combinedTriggerFallback;
};
static ymcc::sleeppower::SharedPowerV1 rawReportPower;
static std::atomic<bool> uiRetirementPending{false};
enum class ReadObservation {OriginalSourceNotApplicable,ContextUnavailable,SessionInactive,Selected,AwaitingHid,OriginalRetained};
struct EligibilityEvidence {};
static bool eligible(EligibilityEvidence*){return ::pendingIsolationReader::eligible();}
static bool domainLogEnabled(const char*){return true;}
static void observeRead(ReadObservation,const Epoch&,bool,bool,bool,bool,const EligibilityEvidence*){}
#include "rog-read.inc"
#if __has_include("rog-capture.inc")
// Simulate only the clock, cached MI05 descriptor, HidP data and callback.
// The real capture path owns the queue, packet, decode and both publications.
static Epoch cacheEpoch;
static HANDLE boundDevice=nullptr;
#include "rog-device.inc"
static std::uint64_t sequence=0,registrationGeneration=1,epochStarted=0,registrationFloor=0;
static ymcc::sleeppower::SharedPowerV1 rawCachePower;
static Device inspect(HANDLE,const std::wstring&,unsigned){throw std::runtime_error("uncached MI05");}
static bool eligible(){return ::pendingIsolationReader::eligible();}
static NTSTATUS rogRawData(HIDP_REPORT_TYPE,PHIDP_DATA data,PULONG count,
        PHIDP_PREPARSED_DATA,PCHAR report,ULONG bytes){
    if(bytes!=16 || *count!=22)return HIDP_STATUS_INVALID_REPORT_LENGTH;
    for(USHORT i=0;i<6;++i){data[i]={};data[i].DataIndex=16+i;data[i].RawValue=i==5?0:32768;}
    if(report[1]){data[6]={};data[6].DataIndex=0;data[6].On=TRUE;}
    *count=report[1]?7:6;
    return HIDP_STATUS_SUCCESS;
}
#define GetMessageTime backgroundUiTestMessageTime
#define HidP_GetData rogRawData
#include "rog-capture.inc"
#undef HidP_GetData
#undef GetMessageTime
static bool deliverRogRaw(const Epoch& epoch,std::uint64_t queued,std::initializer_list<bool> downs){
    if(!boundDevice){
        boundDevice=reinterpret_cast<HANDLE>(std::uintptr_t{7});
        auto& device=devices[boundDevice];
        device.ready=true;device.maxData=22;
        device.info.hid.dwVendorId=0x0b05;device.info.hid.dwProductId=0x1b4c;
        device.caps.UsagePage=1;device.caps.Usage=5;device.caps.InputReportByteLength=16;
        device.caps.NumberInputDataIndices=22;device.caps.NumberLinkCollectionNodes=4;
        device.caps.NumberInputButtonCaps=1;device.caps.NumberInputValueCaps=6;
        auto& button=device.buttons.emplace_back();
        button.page=9;button.usageFirst=1;button.usageLast=16;button.dataFirst=0;button.dataLast=15;
        button.isRange=button.isAbsolute=true;
        constexpr unsigned usages[]={0x30,0x31,0x33,0x34,0x32,0x39};
        for(unsigned i=0;i<6;++i){
            auto& v=device.values.emplace_back();
            v.page=1;v.usageFirst=v.usageLast=usages[i];v.dataFirst=v.dataLast=16+i;
            v.linkCollection=i<2?1:i<4?2:i==4?3:0;
            v.bitSize=i==5?4:16;v.reportCount=1;v.logicalMin=i==5?1:0;v.logicalMax=i==5?8:65535;
            v.isAbsolute=true;
        }
        device.reportLayout=ymcc::controllerhid::PreparedLayout::prepare(device.descriptor());
        check(device.reportLayout.profile()==ymcc::controllerhid::Profile::XusbCombinedZ16Buttons,"ROG Raw profile");
    }
    cacheEpoch=epoch;rawCachePower=g_inputCaptureGamepadSnapshot.sharedPower;
    constexpr auto offset=offsetof(RAWINPUT,data)+offsetof(RAWHID,bRawData);
    std::vector<BYTE> memory(offset+16*downs.size(),0);
    auto* packet=reinterpret_cast<RAWINPUT*>(memory.data());
    packet->header={RIM_TYPEHID,static_cast<DWORD>(memory.size()),boundDevice,0};
    packet->data.hid.dwSizeHid=16;packet->data.hid.dwCount=static_cast<DWORD>(downs.size());
    unsigned i=0;for(bool down:downs)packet->data.hid.bRawData[16*i++ + 1]=down?1:0;
    backgroundUiMessageTick=static_cast<LONG>(queued);
    return commonControllerHidCapture(packet,static_cast<UINT>(memory.size()));
}
#endif
}
#endif
#endif
#undef GetTickCount64
static void observe(bool ui){
    Epoch current;context(current);
    if(eligible())observe(ui,current);
    else {withdraw();reader.port().serviceClosing();} // Production Port::close also services closing.
}
static void checkCachedRawSticks(){
    ymcc::commonhid::CachedRawStickHandoff handoff;
    const Epoch epoch{power,topology,4,5,0};
    const std::uint64_t host=12;
    ymcc::commonhid::Sample raw{isolationFrame(XINPUT_GAMEPAD_A).pad,100,1,true,true,0};
    raw.pad.sThumbLX=18000;raw.pad.sThumbRX=-31000;raw.pad.bLeftTrigger=76;raw.pad.bRightTrigger=45;
    XINPUT_GAMEPAD native{};
    const auto read=[&](std::uint64_t current,const Epoch& source){auto copy=raw;
        const auto mask=handoff.apply(current,source,native,&copy);return std::pair{mask,copy.pad};};
    check(read(host,epoch).first==0 && read(host,epoch).second.sThumbRX==-31000,"stable native neutral preserves an event-driven Raw hold");
    native.sThumbRX=600;check(read(host,epoch).first==0,"small native jitter does not replace Raw axes");
    native.sThumbRX=2400;native.sThumbRY=-4000;
    const auto [mask,pad]=read(host,epoch);
    check(mask==2 && pad.sThumbRX==2400 && pad.sThumbRY==-4000,"native right stick motion is not masked by the same Raw receipt");
    check(pad.sThumbLX==18000 && pad.wButtons==XINPUT_GAMEPAD_A && pad.bLeftTrigger==76 && pad.bRightTrigger==45,
        "native right stick handoff preserves the left stick, buttons and independent triggers");
    native={};const auto up=read(host,epoch);
    check(up.first==2 && up.second.sThumbRX==0 && up.second.sThumbRY==0,"native release does not replay the cached Raw right stick");
    ++raw.sequence;raw.pad.sThumbRX=-15000;
    check(read(host,epoch).first==0 && read(host,epoch).second.sThumbRX==-15000,"new Raw receipt keeps original stick authority");
    native.sThumbLX=2300;check(read(host,epoch).first==1,"left stick moves independently of the right stick");
    check(read(host+1,epoch).first==0,"handoff is not inherited by a new Host");
    native.sThumbLX=4700;check(read(host+1,epoch).first==1,"new Host can observe its own native motion");
    auto next=epoch;++next.topology;
    check(read(host+1,next).first==0,"handoff is not inherited by a new physical source epoch");
    native.sThumbLX=8000;check(read(host+1,next).first==1,"new source can observe its own native motion");
    check(read(0,next).first==0 && read(host+1,next).first==0,"leaving the scoped route retires the handoff");
    raw.isolationSharedRead=true;native.sThumbRX=32767;
    check(read(host+1,next).first==0 && read(host+1,next).second.sThumbRX==-15000,"shared direct HID is not changed");
    raw.isolationSharedRead=false;raw.completeBasic=false;
    check(read(host+1,next).first==0,"incomplete HID reports do not take the stick handoff path");
#if defined(YMCC_ISOLATION_HID_RAW_FENCE_INCLUDE)
    // Exercise the exact production gate and selected Raw copy through Lane.
    ymcc::commonhid::Lane cached;
    raw.completeBasic=true;raw.sequence=1;
    cached.observe(epoch,raw);
    const auto actualRead=[&](SHORT x,bool allowed=true){
        XINPUT_GAMEPAD xinput{};xinput.sThumbLX=x;
        ymcc::commonhid::Sample selected;
        check(cached.read(epoch,true,xinput,selected),"original Raw lane remains selected");
        const auto source=ymccCommonHid::applyWin5CachedRawSticks(epoch,xinput,&selected,allowed);
        return std::pair{source,selected.pad.sThumbLX};
    };
    const bool oldEnabled=g_realStickTest.virtualTargetEnabled;
    const auto oldWakeHost=g_win5WakeReaderHost.load();
    g_realStickTest.virtualTargetEnabled=true;g_inputHostMatchedSteamDeck=true;g_win5WakeReaderHost=0;
    check(actualRead(0).first==0 && actualRead(2400)==std::pair{1u,SHORT{2400}},"admitted Win5 SD Raw cannot mask changed XInput sticks");
    const auto unchanged=std::pair{0u,raw.pad.sThumbLX};
    check(actualRead(0,false)==unchanged && actualRead(7000,false)==unchanged,"non-FSE or unadmitted routes do not hand off sticks");
    g_realStickTest.virtualTargetEnabled=false;
    check(actualRead(0)==unchanged && actualRead(7000)==unchanged,"virtual OFF keeps original source routing");
    g_realStickTest.virtualTargetEnabled=true;g_inputHostMatchedSteamDeck=false;
    check(actualRead(0)==unchanged && actualRead(7000)==unchanged,"non-SD or mismatched Host keeps original routing");
    g_inputHostMatchedSteamDeck=true;g_win5WakeReaderHost=fixtureHost;
    check(actualRead(0)==unchanged && actualRead(7000)==unchanged,"retained wake Host keeps original routing");
    g_win5WakeReaderHost=0;g_machineIdentity.family=YmccFamily::Other;
    check(actualRead(0)==unchanged && actualRead(7000)==unchanged,"other handheld families keep original routing");
    g_machineIdentity.family=YmccFamily::Gpd;g_machineIdentity.deviceClass="other-gpd";
    check(actualRead(0)==unchanged && actualRead(7000)==unchanged,"other GPD models keep original routing");
    g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin5";g_inputHostVirtualIntentWriters=1;
    check(actualRead(0)==unchanged && actualRead(7000)==unchanged,"an in-flight virtual intent cannot borrow axes");
    g_inputHostVirtualIntentWriters=0;g_inputHostMatchedSteamDeck=false;
    g_win5WakeReaderHost=oldWakeHost;g_realStickTest.virtualTargetEnabled=oldEnabled;
#endif
}
#if defined(YMCC_ISOLATION_HID_RAW_FENCE_INCLUDE)
static void checkCombinedTriggers() {
    using namespace ymcc::commonhid;
    const Epoch epoch{1,2,3,4,0};
    Lane raw;
    Sample sample{};
    sample.observedTick=100;
    sample.completeBasic=true;
    const bool oldEnabled=g_realStickTest.virtualTargetEnabled;
    const bool oldMatched=g_inputHostRequestedPersonaMatchesBound.exchange(true);
    const bool oldMatchedSteamDeck=g_inputHostMatchedSteamDeck.load();
    g_realStickTest.virtualTargetEnabled=true;
    const auto host=fixtureHost;
    const auto oldFamily=g_machineIdentity.family;
    const auto oldClass=g_machineIdentity.deviceClass;
    const auto observe=[&](std::uint32_t z) {
        sample.combinedTriggerRaw=z;
        sample.combinedTriggerHost=ymccCommonHid::matchedCombinedTriggerHost();
        ++sample.sequence;
        raw.observe(epoch,sample);
    };
    const auto read=[&](XINPUT_GAMEPAD native={},bool allowed=true) {
        return ymccCommonHid::readCombinedTriggerFallback(raw,epoch,native,allowed);
    };
    const auto checkAxes=[&](BYTE lt,BYTE rt,const char* description) {
        XINPUT_GAMEPAD output{};
        output.sThumbRX=-12000;
        const auto projected=read(output);
        check(projected.apply(host,output) && projected.sequence==sample.sequence &&
            output.bLeftTrigger==lt && output.bRightTrigger==rt && output.sThumbRX==-12000,description);
    };
    Sample ignored;
    for(auto family : {YmccFamily::Gpd,YmccFamily::Other}) {
        g_machineIdentity.family=family;
        g_machineIdentity.deviceClass=family==YmccFamily::Gpd?oldClass:"independent-non-Win5-device";
        for(const auto* persona : {"steamdeck","dualsense-edge","elite"}) {
            // Simulate a matched requested/bound Host using its published flags.
            g_inputHostMatchedSteamDeck=std::string_view(persona)=="steamdeck";
            const std::string target=std::string(persona)+": ";
            observe(36224);
            check(!raw.read(epoch,true,XINPUT_GAMEPAD{},ignored),(target+"trigger-only report leaves Raw buttons and sticks unselected").c_str());
            checkAxes(27,0,(target+"single LT restores a partial left trigger").c_str());
            checkAxes(27,0,(target+"cached report preserves a held LT").c_str());
            observe(32768);
            check(!read().host,(target+"center releases LT").c_str());
            observe(19968);
            checkAxes(0,100,(target+"single RT restores a partial right trigger").c_str());
            observe(32768);
            check(!read().host,(target+"center releases RT").c_str());
            for(const bool cachedLeft:{true,false}){
                const auto z=cachedLeft?65535u:0u;
                observe(z);
                checkAxes(cachedLeft?255:0,cachedLeft?0:255,(target+"raw single trigger initially held").c_str());
                XINPUT_GAMEPAD same{};
                if(cachedLeft)same.bLeftTrigger=171;else same.bRightTrigger=171;
                check(!read(same).host,(target+"matching independent signal wins without disproving a hold").c_str());
                checkAxes(cachedLeft?255:0,cachedLeft?0:255,(target+"same-side hold survives loss of native input").c_str());
                same.bLeftTrigger=120;same.bRightTrigger=200;
                check(!read(same).host,(target+"simultaneous independent signals are never projected").c_str());
                checkAxes(cachedLeft?255:0,cachedLeft?0:255,(target+"native pair alone is not evidence of opposite-only input").c_str());
                XINPUT_GAMEPAD opposite{};
                opposite.wButtons=XINPUT_GAMEPAD_B;
                opposite.sThumbLY=14000;
                if(cachedLeft)opposite.bRightTrigger=171;else opposite.bLeftTrigger=171;
                check(!read(opposite).host,(target+"independent opposite trigger wins").c_str());
                auto released=opposite;
                released.bLeftTrigger=released.bRightTrigger=0;
                check(!read(released).apply(host,released)&&!released.bLeftTrigger&&!released.bRightTrigger&&
                    released.wButtons==XINPUT_GAMEPAD_B&&released.sThumbLY==14000,
                    (target+(cachedLeft?"old LT cannot replay after native RT release":"old RT cannot replay after native LT release")).c_str());
                check(raw.hasSample()&&!raw.selected(),(target+"retiring one projection preserves raw lane selection").c_str());
                raw.observe(epoch,sample);
                check(!read().host,(target+"repeated sequence cannot resurrect an old trigger").c_str());
                observe(z);
                checkAxes(cachedLeft?255:0,cachedLeft?0:255,(target+"new report restores held trigger even at the same magnitude").c_str());
                observe(32768);
            }
        }
    }
    g_machineIdentity.family=oldFamily;
    g_machineIdentity.deviceClass=oldClass;
    observe(65535);
    checkAxes(255,0,"positive endpoint is full LT");
    observe(0);
    checkAxes(0,255,"zero endpoint is full RT, not a missing combined axis");
    observe(65536);
    check(!read().host,"outside the qualified unsigned range supplies no axis");
    observe(15360);
    auto native=XINPUT_GAMEPAD{};
    native.bLeftTrigger=77;
    check(!read(native).host,"native LT already present: leave the whole pair alone");
    native.bLeftTrigger=0;native.bRightTrigger=123;
    check(!read(native).host,"native RT already present: leave the whole pair alone");
    native.bLeftTrigger=77;
    check(!read(native).host && !read().apply(host,native) && native.bLeftTrigger==77 && native.bRightTrigger==123,
        "the native simultaneous pair takes precedence at read and submission");
    auto otherEpoch=epoch;++otherEpoch.occupant;
    check(!ymccCommonHid::readCombinedTriggerFallback(raw,otherEpoch,{},true).host,"retired physical occupant has no fallback");
    check(!read({},false).host,"exit FSE or revoked source admission disables the fallback");
    check(!read().apply(host+1,ignored.pad),"a prepared fallback cannot cross the submission Host epoch");
    ++fixtureHost;
    check(!read().host,"a Host change cannot borrow the old held report");
    fixtureHost=host;
    g_inputHostRequestedPersonaMatchesBound=false;
    check(!read().host,"a mismatched persona cannot borrow the combined axis");
    g_inputHostRequestedPersonaMatchesBound=true;
    sample.independentTriggers=true;observe(36224);
    check(!read().host,"combined recovery never overrides independent HID triggers");
    sample.independentTriggers=false;sample.isolationSharedRead=true;observe(36224);
    check(!read().host,"shared isolation reader has no combined fallback");
    raw.clear();
    check(!read().host,"retired Raw lane has no cached trigger");
    g_inputHostMatchedSteamDeck=oldMatchedSteamDeck;
    g_inputHostRequestedPersonaMatchesBound=oldMatched;
    g_realStickTest.virtualTargetEnabled=oldEnabled;
}

// A prepared binding must survive repeated, independent changes to every role.
// Both supported report shapes use deliberately permuted indices and caps.
static json checkCombinedSignalLayout() {
    using namespace ymcc::controllerhid;
    using ymcc::commonhid::Epoch;
    using SignalVector=std::array<int,7>;
    const auto signals=[](const XINPUT_GAMEPAD& p) -> SignalVector {
        return {p.sThumbLX,p.sThumbLY,p.sThumbRX,p.sThumbRY,p.bLeftTrigger,p.bRightTrigger,p.wButtons};
    };
    const Epoch epoch{1,2,3,4,0};
    json evidence=json::array();
    for (unsigned buttonCount : {10u,16u}) {
        constexpr std::array<unsigned,6> usages{0x30,0x31,0x33,0x34,0x32,0x39};
        const auto indices=buttonCount==10 ? std::array<unsigned,6>{3,1,4,2,5,0}
                                           : std::array<unsigned,6>{4,3,0,1,2,5};
        constexpr std::array<unsigned,6> collections{2,2,1,1,3,0};
        std::array<ValueCaps,6> axes{};
        std::array<DataPoint,6> neutral{};
        for (unsigned role=0;role<usages.size();++role) {
            const bool hat=role==5;
            auto& cap=axes[usages.size()-1-role];
            cap.page=1;
            cap.usageFirst=cap.usageLast=usages[role];
            cap.dataFirst=cap.dataLast=indices[role];
            cap.linkCollection=collections[role];
            cap.bitSize=hat?4:16;
            cap.reportCount=1;
            cap.logicalMin=hat?1:0;
            cap.logicalMax=hat?8:65535;
            cap.isAbsolute=true;
            neutral[role]={indices[role],hat?0u:32768u,false};
        }
        ButtonCaps buttons{};
        buttons.page=9;
        buttons.usageFirst=1;
        buttons.usageLast=buttonCount;
        buttons.dataFirst=6;
        buttons.dataLast=5+buttonCount;
        buttons.isRange=buttons.isAbsolute=true;
        const unsigned reportBytes=buttonCount==10?15:16;
        const Descriptor descriptor{0xBEEF,0x1234,1,5,reportBytes,6+buttonCount,4,6,1,axes,{&buttons,1}};
        const auto prepared=PreparedLayout::prepare(descriptor);
        check(prepared.profile()==(buttonCount==10?Profile::XusbCombinedZ10Buttons:Profile::XusbCombinedZ16Buttons),
            "prepare both supported layouts using roles, not VID/PID or index order");
        // A modified descriptor must fail qualification. The earlier prepared
        // copy owns its indices, so decoding remains independent of the caps.
        auto& z=axes[1];
        const auto validZ=z;
        z.dataFirst=z.dataLast=indices[2];
        check(PreparedLayout::prepare(descriptor).profile()==Profile::Unknown,"reject LT and right-stick X sharing a data index");
        z=validZ;z.linkCollection=collections[2];
        check(PreparedLayout::prepare(descriptor).profile()==Profile::Unknown,"reject combined Z in the right-stick collection");
        z=validZ;z.usageFirst=z.usageLast=0x35;
        check(PreparedLayout::prepare(descriptor).profile()==Profile::Unknown,"reject an unsupported Rz substitution");
        Frame frame;
        ymcc::commonhid::Lane testLane;
        std::uint64_t reportSequence=0;
        constexpr std::uint64_t host=23;
        const auto verify=[&](const char* signal,std::span<const DataPoint> points,SignalVector expected) {
            const Report report{reportBytes,0,points};
            check(decode(prepared,report,frame)==DecodeStatus::PartialCombinedTrigger,"cached map decodes independently of the original caps");
            check(frame.completeBasic && !frame.independentTriggers && !frame.valid.lt && !frame.valid.rt,
                "raw combined capability remains distinct from independent triggers");
            testLane.observe(epoch,{frame.pad,++reportSequence,100,false,true,frame.combinedTriggerRaw,false,host});
            auto output=frame.pad;
            const auto projected=testLane.readCombinedTrigger(epoch,host,output);
            projected.apply(host,output);
            const auto actual=signals(output);
            check(actual==expected,"only the independently stimulated signal may change");
            evidence.push_back({{"buttonCount",buttonCount},{"signal",signal},{"sequence",reportSequence},
                {"combinedZ",frame.combinedTriggerRaw},{"expected",expected},{"actual",actual}});
        };
        constexpr std::array<const char*,7> names{"LX","LY","RX","RY","LT","RT","hat"};
        for (unsigned signal=0;signal<names.size();++signal) {
            const auto role=signal==5?4:signal==6?5:signal;
            auto points=neutral;
            points[role].value=signal==5?19968:signal==6?3:signal==4?36224:40960;
            SignalVector expected{};
            expected[signal]=signal==4?27:signal==5?100:signal==6?XINPUT_GAMEPAD_DPAD_RIGHT:
                (signal==1 || signal==3?-8192:8192);
            verify(names[signal],points,expected);
            verify("release",neutral,{});
        }
        for (unsigned button=0;button<buttonCount;++button) {
            std::array<DataPoint,7> points{};
            std::copy(neutral.begin(),neutral.end(),points.begin());
            points.back()={6+button,0,true};
            constexpr std::array<int,10> expectedButtons{XINPUT_GAMEPAD_A,XINPUT_GAMEPAD_B,XINPUT_GAMEPAD_X,XINPUT_GAMEPAD_Y,
                XINPUT_GAMEPAD_LEFT_SHOULDER,XINPUT_GAMEPAD_RIGHT_SHOULDER,XINPUT_GAMEPAD_BACK,XINPUT_GAMEPAD_START,
                XINPUT_GAMEPAD_LEFT_THUMB,XINPUT_GAMEPAD_RIGHT_THUMB};
            verify("button",points,{0,0,0,0,0,0,button<10?expectedButtons[button]:0});
            check(frame.buttonUsages==(1u<<button),"extended button usages remain independent of the canonical trigger and stick channels");
        }
        std::array<DataPoint,7> held{};
        std::copy(neutral.begin(),neutral.end(),held.begin());
        held[0].value=40960;
        held[1].value=24576;
        held[2].value=24576;
        held[3].value=40960;
        held[5].value=3;
        held.back()={6,0,true};
        constexpr int heldButtons=XINPUT_GAMEPAD_A | XINPUT_GAMEPAD_DPAD_RIGHT;
        held[4].value=36224;
        verify("LT with other signals held",held,{8192,8192,-8192,-8192,27,0,heldButtons});
        held[4].value=19968;
        verify("RT with other signals held",held,{8192,8192,-8192,-8192,0,100,heldButtons});
        held[4].value=32768;
        verify("trigger release with other signals held",held,{8192,8192,-8192,-8192,0,0,heldButtons});
        auto malformed=neutral;
        malformed[4].index=malformed[2].index;
        check(decode(prepared,{reportBytes,0,malformed},frame)==DecodeStatus::RejectedData,
            "reject a report that supplies both fields under the same index");
        check(decode(prepared,{reportBytes,0,{neutral.data(),4}},frame)==DecodeStatus::MissingValue,
            "reject a report missing the required combined Z and hat");
        check(decode(prepared,{reportBytes,1,neutral},frame)==DecodeStatus::RejectedReport,
            "reject a report with another report ID");
        verify("release",neutral,{});
    }
    return evidence;
}
#endif
static void checkColdFseReader(){
    auto& port=reader.port();
    g_win5WakeReaderHost=0;
    g_controllerIsolationHidPermit.store(nullptr);
    const auto configure=[](bool enabled,const char* target){
        g_realStickTest.virtualTargetEnabled=enabled;
        g_inputHostRecoveryIntent.configure(json::object(),"",true,enabled,target);
    };
    const Epoch slot{power,topology,4,5,0};
    ymcc::commonhid::Sample out;
    const auto read=[&]{return lane.readWakeFallback(slot,sampleReadAllowed(true),{},clockTick,out);};
    const auto tick=[&](bool primary=false){++clockTick;observe(true,slot,primary);};
    const auto close=[&]{if(port.pending())port.complete(isolationFrame(XINPUT_GAMEPAD_B));tick(true);};
    const auto arm=[&]{coldHost=fixtureHost;coldDemand=g_inputHostRecoveryIntent.revision();
        coldPower=power;coldBoundary=g_sleepPowerDispatch.observedSleepBoundarySequence();};
    fixtureFse=false;g_xinputPhysicalSourceLocked=true;
    configure(true,"steamdeck");
    tick();check(!port.bound(),"ordinary mode does not open a cold reader");
    fixtureFse=true;tick();check(!port.bound(),"manual SD without a boot grant does not open a cold reader");
    // Win5 014828: the first qualified Raw arrived about 19 s into an unchanged SD Host.
    for(const bool withBootGrant:{false,true}){
        if(withBootGrant)arm();
        const auto bootHost=fixtureHost,bootIntent=g_inputHostRecoveryIntent.revision();
        const auto beforeBind=port.bindCalls,beforeDiscard=port.discardedFrames;
        ymcc::commonhid::Lane raw;
        std::uint64_t rawSequence=0;
        const auto replayRaw=[&](WORD buttons){
            raw.observe(slot,{isolationFrame(buttons).pad,++rawSequence,clockTick,false,true,0});
            const bool selected=withBootGrant
                ? raw.readColdPrimary(slot,{},clockTick,lane.selected(),out)
                : raw.read(slot,true,{},out);
            tick(selected);
            return selected;
        };
        tick();
        clockTick+=18902;tick();
        check(!read() && !raw.hasSample() && port.pending()==withBootGrant,
              "a quiet cold startup must not synthesize activity or retire its waiting source");
        check(!replayRaw(0) && !read(),"first neutral Raw is not an active source");
        clockTick+=15;
        check(replayRaw(XINPUT_GAMEPAD_DPAD_RIGHT) && out.pad.wButtons==XINPUT_GAMEPAD_DPAD_RIGHT && !out.isolationSharedRead,
              "late original Raw RIGHT reaches the existing startup Host instead of waiting for the direct reader");
        check(!port.bound() && !read(),"the original Raw selection retires the redundant direct lane");
        if(withBootGrant)close();
        clockTick+=140;
        check(replayRaw(0) && !out.pad.wButtons,"Raw RIGHT release is preserved after direct retirement");
        check(replayRaw(XINPUT_GAMEPAD_DPAD_LEFT) && out.pad.wButtons==XINPUT_GAMEPAD_DPAD_LEFT,
              "subsequent original Raw LEFT stays selected");
        check(replayRaw(0) && !out.pad.wButtons,"subsequent original Raw release remains neutral");
        check(port.returned() && port.bindCalls==beforeBind+(withBootGrant?1u:0u) &&
              port.discardedFrames==beforeDiscard+(withBootGrant?1u:0u) &&
              fixtureHost==bootHost && g_inputHostRecoveryIntent.revision()==bootIntent,
              "late Raw neither rebinds the direct reader nor changes the startup Host or intent");
        coldHost=0;
    }
    g_hidHidePhysicalIdentity.vendorId=0x0b05;g_hidHidePhysicalIdentity.productId=0x1234;
    for(const char* target:{"steamdeck","elite","dualsense-edge"}){
        configure(true,target);arm();
        g_hidHidePhysicalIdentity.resolved=false;
        tick();check(!port.bound(),"an unproven physical source cannot open the port");
        g_hidHidePhysicalIdentity.resolved=true;
        tick(true);check(!port.bound(),"a healthy original source avoids the direct reader");
        tick();check(key.coldIntent && port.bound() && port.pending() && !read(),"current scoped reader awaits a real sample regardless of target or VID/PID");
        port.complete(isolationFrame(XINPUT_GAMEPAD_A));tick();
        check(read()&&out.pad.wButtons==XINPUT_GAMEPAD_A&&out.isolationSharedRead,"first fresh cold DOWN is selected");
        port.complete(isolationFrame(0));tick();
        check(read()&&!out.pad.wButtons,"fresh cold UP releases the selected DOWN");
        configure(false,"disabled");tick();
        check(!read()&&!port.bound()&&port.pending(),"OFF immediately fences selection and retires the read");
        close();check(port.returned()&&!read(),"late old DOWN is discarded during return");
    }
    configure(true,"steamdeck");arm();tick();
    check(port.pending(),"cold current read is in flight at FSE departure");
    fixtureFse=false;tick();close();
    check(port.returned()&&!read(),"departure releases the only reader");
    fixtureFse=true;tick();check(!port.bound(),"same boot grant is not reused on later FSE reentry");
    ymcc::commonhid::Lane original;
    const auto old=clockTick;
    original.observe(slot,{isolationFrame(XINPUT_GAMEPAD_A).pad,1,old,false,true,0});
    clockTick+=251;
    check(!original.readColdPrimary(slot,{},clockTick,true,out),"stale cached Raw DOWN cannot replace direct input");
    original.observe(slot,{isolationFrame(0).pad,2,clockTick,false,true,0});
    check(original.readColdPrimary(slot,{},clockTick,true,out)&&!out.pad.wButtons,"fresh Raw UP wins a cold handoff without replay");
    coldHost=0;g_hidHidePhysicalIdentity.vendorId=0x045e;g_hidHidePhysicalIdentity.productId=0x028e;
}
#if defined(YMCC_ISOLATION_HID_RAW_FENCE_INCLUDE) && __has_include("rog-read.inc")
static void checkRogManualFseReader(){
    // 022432: manual Steam Deck, native slot live, no new Raw reports after hide.
    auto& port=reader.port();
    g_realStickTest.virtualTargetEnabled=true;
    g_inputHostRecoveryIntent.configure(json::object(),"",true,true,"steamdeck");
    g_inputHostRequestedPersonaMatchesBound=true;
    g_inputHostMatchedSteamDeck=true;
    g_xinputPhysicalSourceLocked=true;
    g_controllerIsolationHidPermit.store(nullptr);
    g_win5WakeReaderHost=0;
    fixtureFse=true;
    port.serviceOnClose=true;
    const auto prior=g_hidHidePhysicalIdentity;
    g_hidHidePhysicalIdentity={true,0x0b05,0x1b4c,"USB\\VID_0B05&PID_1B4C\\test",
        R"(\\?\hid#vid_0b05&pid_1b4c&mi_05&ig_00#test#{hid})"};
    fixtureSlot=LR"(\\?\HID#VID_0B05&PID_1B4C&MI_05&IG_00#other#{xusb})";
    const auto host=fixtureHost;
    const auto before=port.bindCalls;
    XINPUT_GAMEPAD pad{};
    ymccCommonHid::CommonControllerHidRead receipt;
    const auto read=[&](XINPUT_GAMEPAD native=XINPUT_GAMEPAD{},bool ui=true){
        ++clockTick;receipt={};pad=native;
        return ymccCommonHid::commonControllerHidRead(pad,receipt,true,ui);
    };
    check(!read()&&!port.bound(),"ROG no accepted Host, no direct bind");
    coldHost=g_rogFseReaderHost=host;coldPower=power;
    coldDemand=g_inputHostRecoveryIntent.revision();
    coldBoundary=g_sleepPowerDispatch.observedSleepBoundarySequence();
    check(!read()&&!port.bound(),"ROG identical model with a different physical instance is rejected");
    fixtureSlot=LR"(\\?\HID#VID_0B05&PID_1B4C&MI_05&IG_00#test#{xusb})";
    g_hidHidePhysicalIdentity.productId=0x1234;
    check(!read()&&!port.bound(),"ROG wrong selected product cannot bind");
    g_hidHidePhysicalIdentity.productId=0x1b4c;
    fixtureFse=false;
    check(!read()&&!port.bound(),"ROG desktop cannot use the SD reader");
    fixtureFse=true;
    check(!read() && port.pending() && key.rogFse && port.bindCalls==before+1,"manual ROG SD arms one read without a boot grant");
    const auto report=[&](WORD mask,unsigned z=32768){
        auto f=isolationFrame(mask);f.combinedTriggerRaw=z;port.complete(f);
    };
    report(0);
    check(!read()&&!receipt.combinedTriggerFallback.host,"ROG neutral does not produce a button or trigger");
    for(const WORD button:{0x1000,0x2000,0x4000,0x8000,0x100,0x200,0x20,0x10,0x40,0x80,1,2,4,8,9,10,5,6,0x1101}){
        report(button);
        check(read() && pad.wButtons==button && receipt.isolationSharedRead,"ROG single physical mask");
        const auto seq=receipt.sequence;
        clockTick+=2000;
        check(read({},false)&&receipt.sequence==seq&&pad.wButtons==button,"BUS hold neither invents a new report nor drops the button");
        report(0);
        check(read()&&!pad.wButtons&&receipt.sequence>seq,"ROG release reaches original reader");
        check(read({},false)&&!pad.wButtons,"ROG old DOWN is not replayed");
    }
    report(0,65535);
    check(read()&&receipt.combinedTriggerFallback.apply(host,pad)&&pad.bLeftTrigger==255&&!pad.bRightTrigger,"ROG direct LT");
    report(0,0);
    check(read()&&!receipt.combinedTriggerFallback.apply(host+1,pad)&&receipt.combinedTriggerFallback.apply(host,pad)&&
          !pad.bLeftTrigger&&pad.bRightTrigger==255,"ROG direct RT restricted to its Host");
    XINPUT_GAMEPAD analog{};analog.bLeftTrigger=33;analog.bRightTrigger=99;analog.sThumbLX=17000;
    report(XINPUT_GAMEPAD_A,65535);
    check(read(analog)&&pad.wButtons==XINPUT_GAMEPAD_A&&pad.bLeftTrigger==33&&pad.bRightTrigger==99&&
          !receipt.combinedTriggerFallback.host&&pad.sThumbLX==17000,"ROG preserves independent native analogs with digital HID");
    check(port.bindCalls==before+1,"ROG all controls share one binding");
    fixtureFse=false;check(!read()&&!pad.wButtons&&!port.bound(),"ROG departure drops held DOWN");
    report(XINPUT_GAMEPAD_B);read();
    check(port.returned(),"ROG departure settles late completion");
    fixtureFse=true;check(!read()&&port.pending(),"ROG same live SD reenters FSE without stale state");
    report(0,65535);
    check(read()&&receipt.combinedTriggerFallback.host==host,"ROG trigger alone can select the fresh report");
    report(XINPUT_GAMEPAD_A);check(read()&&pad.wButtons==XINPUT_GAMEPAD_A,"ROG fresh A");
    Epoch epoch;context(epoch);
    ymccCommonHid::rawReportPower=backgroundUiPower;
    ymccCommonHid::lane.observe(epoch,{isolationFrame(XINPUT_GAMEPAD_A).pad,1,clockTick,false,true,32768,false,host});
    XINPUT_GAMEPAD physical{};physical.wButtons=XINPUT_GAMEPAD_B;
    check(!read(physical)&&pad.wButtons==XINPUT_GAMEPAD_B&&!port.bound(),"native button takes over as one mask without merging cached A");
    report(XINPUT_GAMEPAD_A);
    check(!read()&&!pad.wButtons&&port.returned(),"late direct DOWN cannot replay on native UP");
    check(!ymccCommonHid::lane.hasSample(),"ROG native takeover retires Raw held before native UP");
    ymccCommonHid::isolationDirect::backgroundRetirementPending=false;
    ymccCommonHid::lane.observe(epoch,{isolationFrame(XINPUT_GAMEPAD_B).pad,2,clockTick,false,true,32768,false,host});
    check(!read()&&!pad.wButtons&&!port.bound(),"ROG delayed Raw duplicate after native UP cannot synthesize a second press");
    const bool rawUiRetired=ymccCommonHid::isolationDirect::backgroundRetirementPending.load();
    const auto nativeUp=clockTick-1;
    const auto evalAtUp=evaluations;
    backgroundUiPower.generation=power;
    g_inputCaptureGamepadSnapshot.sharedPower=backgroundUiPower;
    ymccBackgroundUi::lane.clear();
    clockTick+=8;
    check(ymccCommonHid::deliverRogRaw(epoch,nativeUp-20,{true,false}) &&
          evaluations==evalAtUp && !ymccBackgroundUi::lane.hasSample() && !ymccCommonHid::lane.hasSample(),
          "ROG native UP rejects the late Raw batch before UI and BUS");
    check(!read()&&!pad.wButtons&&port.pending(),"ROG direct read rearms after navigation without replacing Host");
    // 18:59:17.668 in the returned MI05 trace: 93 ms from previous UP.
    clockTick=nativeUp+93;
    check(ymccCommonHid::deliverRogRaw(epoch,clockTick,{true})&&evaluations==evalAtUp+1&&
          read()&&pad.wButtons==XINPUT_GAMEPAD_A&&!receipt.isolationSharedRead,
          "ROG second tap inside one queue horizon is not suppressed");
    report(XINPUT_GAMEPAD_B);
    check(read()&&pad.wButtons==XINPUT_GAMEPAD_A&&port.returned(),"ROG returning direct read cannot replace a fresh tap");
    clockTick+=77;
    check(ymccCommonHid::deliverRogRaw(epoch,clockTick,{false})&&read()&&!pad.wButtons,
          "ROG quick tap releases normally");
    check(!read(physical)&&pad.wButtons==XINPUT_GAMEPAD_B,"ROG native direction retakes the mask");
    check(!read()&&!pad.wButtons,"ROG native direction releases");
    const auto nextUp=clockTick;
    clockTick+=7;
    check(!read({},false)&&!port.bound(),"BUS cannot rebind the closed port");
    check(!read()&&port.pending(),"ROG UI can rearm with no Raw reports");
    clockTick=nextUp+92;
    report(XINPUT_GAMEPAD_B);
    check(read()&&pad.wButtons==XINPUT_GAMEPAD_B&&receipt.isolationSharedRead,
          "ROG same button can return via direct HID after 93ms");
    report(0);check(read()&&!pad.wButtons,"ROG direct second tap releases");
    check(!read(physical)&&pad.wButtons==XINPUT_GAMEPAD_B,"ROG last native takeover");
    report(XINPUT_GAMEPAD_B);
    check(!read()&&!pad.wButtons&&port.returned(),"ROG no final late replay");
    ++fixtureHost;
    check(!read()&&!port.bound(),"a replacement Host cannot borrow the SD grant");
    coldHost=g_rogFseReaderHost=fixtureHost;
    check(!read()&&port.pending(),"replacement starts with a new physical read");
    g_realStickTest.virtualTargetEnabled=false;
    check(!read()&&!port.bound(),"OFF revokes an in-flight ROG read");
    report(XINPUT_GAMEPAD_A);
    check(!read()&&!pad.wButtons&&port.returned(),"OFF discards the final late completion");
    // The physical slot need not disappear between two SD incarnations.
    // Simulate held OFF input, three full ON/OFF periods and a fresh Raw
    // report that takes over from the direct reader in each period.
    std::uint64_t rawSeq=10;
    const auto raw=[&](WORD buttons,std::uint64_t publishedHost){
        ymccCommonHid::rawReportPower=backgroundUiPower;
        ymccCommonHid::lane.observe(epoch,{isolationFrame(buttons).pad,++rawSeq,clockTick,false,true,32768,false,publishedHost});
    };
    for(unsigned cycle=0;cycle<3;++cycle){
        g_inputHostRecoveryIntent.configure(json::object(),"",true,false,"disabled");
        fixtureHost=0;
        read();
        clockTick+=300;
        raw(XINPUT_GAMEPAD_X,0);
        check(read()&&pad.wButtons==XINPUT_GAMEPAD_X,"ordinary OFF Raw works between ROG sessions");
        const auto beforeStart=clockTick;
        g_realStickTest.virtualTargetEnabled=true;
        g_inputHostRecoveryIntent.configure(json::object(),"",true,true,"steamdeck");
        coldDemand=g_inputHostRecoveryIntent.revision();
        coldHost=g_rogFseReaderHost=fixtureHost=host+10+cycle;
        const auto binds=port.bindCalls;
        check(!read()&&!pad.wButtons&&port.pending()&&port.bindCalls==binds+1,
              "ROG reopening cannot inherit a held Raw button from OFF");
        check(!ymccCommonHid::win5WakeRawAllowed(beforeStart),"ROG pending pre-start WM_INPUT is fenced");
        report(XINPUT_GAMEPAD_A);
        check(read()&&pad.wButtons==XINPUT_GAMEPAD_A&&receipt.isolationSharedRead,"ROG current direct input works after rearm");
        const auto queuedDown=clockTick;
        clockTick+=24;
        report(0);
        check(read()&&!pad.wButtons&&receipt.isolationSharedRead,"ROG direct UP before queued Raw delivery");
        clockTick+=12;
        const auto releasedAt=receipt.observedTick;
        const auto duplicate=[&](WORD mask,std::uint64_t tick){
            return key.rogFse && lane.staleRogRawButtons(epoch,fixtureHost,tick,mask);
        };
        check(ymccCommonHid::win5WakeRawAllowed(queuedDown),"delayed press passes the session fence");
        ymccBackgroundUi::lane.clear();
        const auto evalBefore=evaluations;
        const auto observedBefore=ymccCommonHid::sequence;
        if(!cycle){
            // Model the previous generation even if test order changes.
            g_inputCaptureGamepadSnapshot.sharedPower.generation=power+1;
            check(!ymccCommonHid::deliverRogRaw(epoch,queuedDown,{true})&&evaluations==evalBefore,
                  "ROG Raw rejects a stale power snapshot before handoff");
            backgroundUiPower.generation=power;
            g_inputCaptureGamepadSnapshot.sharedPower=backgroundUiPower;
        }
        const auto retiredBefore=ymccCommonHid::pipelineCounts[static_cast<unsigned>(ymccCommonHid::PipelineStage::RetiredBatch)].load();
        check(ymccCommonHid::deliverRogRaw(epoch,queuedDown,{true})&&evaluations==evalBefore&&
              observedBefore==ymccCommonHid::sequence&&!ymccCommonHid::lane.hasSample()&&!ymccBackgroundUi::lane.hasSample()&&
              ymccCommonHid::pipelineCounts[static_cast<unsigned>(ymccCommonHid::PipelineStage::RetiredBatch)]==retiredBefore+1,
              "ROG stale WM_INPUT reaches neither evaluator nor Raw/UI cache");
        check(read()&&!pad.wButtons&&receipt.isolationSharedRead&&port.bound(),
              "ROG delayed Raw DOWN must not repeat a press already released by direct HID");
        auto other=epoch;++other.occupant;
        check(!lane.staleRogRawButtons(epoch,fixtureHost+1,queuedDown,XINPUT_GAMEPAD_A)&&
              !lane.staleRogRawButtons(other,fixtureHost,queuedDown,XINPUT_GAMEPAD_A),
              "ROG release belongs to one Host and physical occupant");
        check(!duplicate(0,queuedDown)&&!duplicate(XINPUT_GAMEPAD_B,queuedDown)&&
              !duplicate(XINPUT_GAMEPAD_A|XINPUT_GAMEPAD_B,queuedDown),"ROG preserves Raw UP and unseen chords");
        check(!duplicate(XINPUT_GAMEPAD_A,releasedAt)&&!duplicate(XINPUT_GAMEPAD_A,clockTick),
              "ROG same-tick and later presses stay eligible");
        report(XINPUT_GAMEPAD_A);
        check(read()&&pad.wButtons==XINPUT_GAMEPAD_A,"ROG following direct press remains usable");
        ++clockTick;
        check(ymccCommonHid::win5WakeRawAllowed(clockTick),"ROG fresh Raw input need not wait");
        check(ymccCommonHid::deliverRogRaw(epoch,queuedDown,{true,false})&&evaluations==evalBefore&&
              ymccCommonHid::sequence==observedBefore&&read()&&pad.wButtons==XINPUT_GAMEPAD_A&&
              receipt.isolationSharedRead,"ROG queued UP from the old tap cannot release a second direct A");
        check(!duplicate(0,releasedAt)&&!duplicate(0,clockTick),"ROG equal and later Raw UP remain eligible");
        check(ymccCommonHid::deliverRogRaw(epoch,clockTick,{false})&&evaluations==evalBefore+1&&
              ymccCommonHid::sequence==observedBefore+1,"ROG new UP hands off to Raw");
        check(read()&&!pad.wButtons&&!receipt.isolationSharedRead&&!port.bound(),"ROG Raw release hands back the direct read");
        check(ymccCommonHid::deliverRogRaw(epoch,clockTick,{true})&&evaluations==evalBefore+2&&
              read()&&pad.wButtons==XINPUT_GAMEPAD_A,"ROG fresh Raw A is actionable after an old A");
        check(ymccCommonHid::deliverRogRaw(epoch,clockTick,{false})&&read()&&!pad.wButtons,
              "ROG fresh Raw release remains actionable");
        report(XINPUT_GAMEPAD_B);
        raw(XINPUT_GAMEPAD_Y,fixtureHost);
        check(read()&&pad.wButtons==XINPUT_GAMEPAD_Y&&port.returned(),"ROG discards the late direct B after Raw takeover");
        const auto beforeOff=clockTick;
        g_realStickTest.virtualTargetEnabled=false;
        fixtureHost=0;
        check(!read()&&!pad.wButtons&&!ymccCommonHid::lane.hasSample()&&port.returned(),
              "ROG OFF does not inherit the prior virtual period Raw Y");
        check(!ymccCommonHid::win5WakeRawAllowed(beforeOff),"ROG queued pre-OFF Raw is retired");
    }
    check(rawUiRetired,"ROG duplicate Raw is retired in background UI as well as BUS");
    g_rogFseReaderHost=0;coldHost=0;fixtureHost=host;
    g_inputHostRequestedPersonaMatchesBound=false;g_inputHostMatchedSteamDeck=false;
    port.serviceOnClose=false;g_hidHidePhysicalIdentity=prior;fixtureSlot=L"slot";
}
#endif
static void checkWin5WakeReader(){
    auto& port=reader.port();
    g_realStickTest.virtualTargetEnabled=true;
    g_xinputPhysicalSourceLocked=true;
    g_wakeKeptTargetGeneration=power;
    g_wakeKeptTargetSuspendSerial=7;
    const auto configure=[](bool target,const char* persona,unsigned revision=1){
        g_inputHostRecoveryIntent.configure(json{{"outputTarget",{{"revision",revision}}}},"",true,target,persona);
    };
    configure(true,"steamdeck");
    const Epoch slot{power,topology,4,5,0};
    ymcc::commonhid::Sample output;
    const auto read=[&](XINPUT_GAMEPAD original={}){
        auto current=slot;current.power=power;
        return lane.readWakeFallback(current,sampleReadAllowed(true),original,clockTick,output);
    };
    const auto down=isolationFrame(XINPUT_GAMEPAD_A),up=isolationFrame(0);
    observe(true);
    check(!port.bindCalls,"non-Win5 or non-SD wake without the original Host permit must not open HID");
    check(std::string_view(publishWin5WakeReader(fixtureHost,fixtureHost,g_inputHostRecoveryIntent.revision()))=="published",
        "current SD demand publishes the retained wake reader permit");
    observe(false);
    check(!port.bindCalls,"BUS does not open the shared port");
    observe(true);
    check(port.bindCalls==1 && !read(),"first wake opens one exact read; waiting is not activity");
    port.complete(up);++clockTick;observe(true);
    check(!read(),"a real neutral alone cannot select the backup");
    port.complete(down);++clockTick;observe(true);
    check(read() && output.pad.wButtons==XINPUT_GAMEPAD_A,"fresh HID DOWN replaces neutral XInput");
    clockTick+=300;observe(false);
    check(read() && output.pad.wButtons==XINPUT_GAMEPAD_A,"a selected live event-driven hold does not expire on a quiet report stream");
    port.complete(up);++clockTick;observe(true);
    check(read() && !output.pad.wButtons,"fresh UP releases the selected backup");
    const auto oldSequence=output.sequence;
#if defined(YMCC_ISOLATION_HID_RAW_FENCE_INCLUDE)
    check(ymccCommonHid::win5WakeRawAllowed(),"retained READY permits Raw data");
    ++clockTick;const auto queuedBeforeSleep=clockTick;
    check(ymccCommonHid::win5WakeRawAllowed(queuedBeforeSleep),"new pre-sleep Raw is current before the boundary");
    ymccCommonHid::lane.observe(slot,{down.pad,1,clockTick,false,true,0});
    check(ymccCommonHid::lane.read(slot,true,{},output),"test begins with a cached active Raw report");
    const auto dispatchBefore=ymccCommonHid::dispatchGeneration;
#endif
    beginQuery();observe(true);
    check(!read() && !port.bound() && port.cancelCalls==1,"new sleep immediately revokes old selection");
    cancelQuery();g_sharedPowerSuspendSerial=8;observe(true);
    check(!read() && port.bindCalls==1,"same-generation second sleep cannot use the first completion");
#if defined(YMCC_ISOLATION_HID_RAW_FENCE_INCLUDE)
    check(ymccCommonHid::win5WakeRawAllowed() && !ymccCommonHid::lane.hasSample() &&
        ymccCommonHid::dispatchGeneration>dispatchBefore,"same-generation Ready retires cached Raw and its batch token");
    check(!ymccCommonHid::win5WakeRawAllowed(queuedBeforeSleep),"a Raw DOWN queued before the sleep boundary is rejected");
#endif
    g_wakeKeptTargetSuspendSerial=8;observe(true);
    check(!read() && port.bindCalls==1,"new retained wake cannot open before old read returns");
    port.complete(down);++clockTick;observe(true);
    check(!read() && port.bindCalls==2 && port.discardedFrames==1,"late first-wake DOWN is discarded before rebinding");
#if defined(YMCC_ISOLATION_HID_RAW_FENCE_INCLUDE)
    check(!ymccCommonHid::win5WakeRawAllowed(queuedBeforeSleep) && !ymccCommonHid::lane.hasSample(),
        "direct port completion cannot revive old Raw data");
    check(ymccCommonHid::win5WakeRawAllowed(clockTick),"a new queued Raw report is not held behind the direct port");
    ymccCommonHid::lane.observe(slot,{up.pad,2,clockTick,false,true,0});
    check(!ymccCommonHid::lane.read(slot,true,{},output),"fresh Raw neutral cannot resurface the old DOWN");
    ++clockTick;
    check(ymccCommonHid::win5WakeRawAllowed(clockTick),"fresh Raw DOWN remains admissible");
    ymccCommonHid::lane.observe(slot,{down.pad,3,clockTick,false,true,0});
    check(ymccCommonHid::lane.read(slot,true,{},output) && output.pad.wButtons==XINPUT_GAMEPAD_A,
        "fresh Raw DOWN selects when the original source is neutral");
    ymccCommonHid::lane.clear();
#endif
    port.complete(down);++clockTick;observe(true);
    check(read() && output.sequence>oldSequence,"fresh second-wake DOWN reaches the same source and Host");
    XINPUT_GAMEPAD native{};native.wButtons=XINPUT_GAMEPAD_B;
    check(!read(native) && !read(),"live XInput resumes authority without replaying cached HID");
    port.complete(down);port.duringPoll=coalesceQuery;++clockTick;observe(true);
    check(!read() && !port.bound(),"a late shared notification invalidates in-flight HID completion");
    port.complete(down);++clockTick;observe(true);
    check(!read() && port.bindCalls==3,"a false sleep query allows a clean rebind without accepting prior data");
    for(unsigned boundary=0;boundary<7;++boundary){
        port.complete(down);++clockTick;observe(true);
        check(read(),"negative control starts with an active current sample");
        if(boundary==0)fixtureFse=false;
        if(boundary==1)configure(true,"xbox");
        if(boundary==2)g_realStickTest.virtualTargetEnabled=false;
        if(boundary==3)externalPriority=true;
        if(boundary==4)++fixtureHost;
        if(boundary==5)returningPhysical=true;
        if(boundary==6)g_inputHostPowerAdmissionRevoked=true;
        observe(false);
        check(!read() && !port.bound(),"FSE exit, stale intent, OFF, external, Host, physical return or power revocation retires data");
        port.complete(up);observe(false);
        check(port.returned(),"retired shared read discards its terminal report");
        fixtureFse=true;g_realStickTest.virtualTargetEnabled=true;
        externalPriority=false;fixtureHost=9;returningPhysical=false;g_inputHostPowerAdmissionRevoked=false;
        if(boundary==1){
            const auto original=g_win5WakeReaderDemand.load();
            configure(true,"steamdeck");
            observe(true);
            check(!port.bound()&&!read(),"returning from a different persona does not revive the old wake permit");
            configure(false,"disabled");configure(true,"steamdeck");
            g_win5WakeReaderHost=0;
            check(std::string_view(publishWin5WakeReader(fixtureHost,fixtureHost,original))=="demand-changed"&&!g_win5WakeReaderHost,
                "an OFF/ON sequence cannot renew the original demand at publication");
            check(std::string_view(publishWin5WakeReader(fixtureHost+1,fixtureHost,g_inputHostRecoveryIntent.revision()))=="arm-host-mismatch"&&!g_win5WakeReaderHost,
                "a replacement Host cannot inherit the original permit");
            check(std::string_view(publishWin5WakeReader(fixtureHost,fixtureHost,g_inputHostRecoveryIntent.revision()))=="published",
                "the remaining negative controls use a new simulated proof");
        }
        observe(true);
        check(port.bound() && !read(),"restored authority opens only a fresh read");
    }
#if defined(YMCC_ISOLATION_HID_RAW_FENCE_INCLUDE)
    check(ymccCommonHid::win5WakeRawAllowed(),"retained reader arms Raw handoff tracking");
    ++clockTick;const auto queuedBeforeWithdraw=clockTick;
    ymccCommonHid::lane.observe(slot,{down.pad,4,clockTick,false,true,0});
    check(ymccCommonHid::lane.read(slot,true,{},output),"retirement control starts with cached Raw DOWN");
    coalesceQuery();++g_sharedPowerSuspendSerial;
    g_win5WakeReaderHost=0; // Host process itself was not replaced.
    check(!ymccCommonHid::win5WakeRawAllowed(queuedBeforeWithdraw) && !ymccCommonHid::lane.hasSample(),
        "withdrawing authority before READY observation still retires cached and queued Raw DOWN");
    check(!ymccCommonHid::win5WakeRawAllowed(clockTick),"the exact handoff tick cannot pass as a fresh message");
    ++clockTick;
    check(ymccCommonHid::win5WakeRawAllowed(clockTick),"the next fresh ordinary Raw report is not blocked");
    clockTick+=251;
    check(ymccCommonHid::win5WakeRawAllowed(queuedBeforeWithdraw),"departed wake stops applying its fence after the original queue-age bound");
#endif
    withdraw();port.complete(up);port.serviceClosing();
    check(port.returned(),"shared port returns all simulated resources");

    // Exercise actual public Dispatch transitions, not two repeats of a cancelled query.
    const auto retainedHost=fixtureHost,retainedIntent=g_inputHostRecoveryIntent.revision();
    const auto grantRetainedReader=[&](std::uint64_t armedDemand){
        g_wakeKeptTargetGeneration=power;
        g_wakeKeptTargetSuspendSerial=g_sharedPowerSuspendSerial.load();
        return std::string_view(publishWin5WakeReader(retainedHost,fixtureHost,armedDemand));
    };
    check(grantRetainedReader(retainedIntent)=="published","retained Host begins with an existing current permit");
    observe(true);
    check(port.bound()&&port.pending()&&!read(),"retained Host starts the repeated wake check with no cached selection");
    auto previousSelection=sequence;
    unsigned refreshRevision=2;
    struct WakeCycle {WORD button;bool advanceGeneration,activeFirst;};
    const WakeCycle cycles[]{
        {XINPUT_GAMEPAD_X,false,false},{XINPUT_GAMEPAD_Y,false,false},{XINPUT_GAMEPAD_A,false,false},
        // Win5 field order: neutral first, held on the first report, neutral first.
        {XINPUT_GAMEPAD_X,true,false},{XINPUT_GAMEPAD_Y,true,true},{XINPUT_GAMEPAD_A,true,false},
    };
    for(const auto& cycle:cycles){
        const auto oldPower=power;
        const auto button=cycle.button;
        const auto oldSerial=g_sharedPowerSuspendSerial.load(),oldNotice=g_sleepPowerDispatch.observedSequence();
        const auto binds=port.bindCalls,discarded=port.discardedFrames;
        const auto suspend=g_sleepPowerDispatch.window(PBT_APMSUSPEND,++clockTick);
        check(suspend.sequence>oldNotice&&g_sleepPowerDispatch.pendingSuspend(),"public suspend is observed before withdrawing the wake reader");
        observe(false);
        check(!read()&&!port.bound()&&port.pending(),"a public suspend retires selection and holds the old I/O until completion");
        g_win5WakeReaderHost=0;g_inputReady=false;g_powerLifecycle=PowerLifecycle::Suspended;
        ++g_sharedPowerSuspendSerial;
        g_sleepPowerDispatch.complete(suspend,clockTick);
        const auto resume=g_sleepPowerDispatch.window(PBT_APMRESUMEAUTOMATIC,++clockTick);
        check(resume.sequence>suspend.sequence,"the public resume belongs to a later notification in this cycle");
        if(cycle.advanceGeneration)++power;
        g_powerLifecycle=PowerLifecycle::Ready;g_inputReady=true;
        g_sleepPowerDispatch.complete(resume,clockTick);
        const auto armedDemand=g_inputHostRecoveryIntent.revision();
        const auto oldWriterRevision=g_inputHostVirtualIntentRevision.load();
        ++g_inputHostVirtualIntentWriters;++g_inputHostVirtualIntentRevision;
        configure(true,"steamdeck",refreshRevision++);
        const bool writerAtCompletion=button==XINPUT_GAMEPAD_Y;
        const auto finishRefresh=[] {++g_inputHostVirtualIntentRevision;--g_inputHostVirtualIntentWriters;};
        if(!writerAtCompletion)finishRefresh();
        port.complete(down);++clockTick;observe(true);
        check(!read()&&port.returned()&&port.bindCalls==binds&&port.discardedFrames==discarded+1,
            "Ready without the current permit drains the previous cycle's DOWN without opening a port");

        check(g_inputHostVirtualIntentRevision!=oldWriterRevision && armedDemand==retainedIntent &&
            grantRetainedReader(armedDemand)=="published","same-value refresh between arm and completion cannot retire SD demand");
        if(writerAtCompletion){
            observe(true);
            check(!read()&&port.bindCalls==binds,"published wake cannot read while the settings writer is active");
            finishRefresh();
        }
        observe(false);
        check(port.bindCalls==binds&&!read(),"BUS does not open or synthesize input for the retained Host");
        observe(true);
        check(port.bindCalls==binds+1&&port.pending()&&!read(),"a permitted but silent port is not proof of restored input");
        const auto& opened=port.bindKeys.back();
        check(opened.power==oldPower+(cycle.advanceGeneration?1:0)&&opened.edge==retainedHost&&opened.wakeIntent==retainedIntent&&
            opened.wakeSuspend==oldSerial+1&&opened.wakeNotice==resume.sequence,
            "each resume uses the current generation and its own suspend serial and notice with the same Host and demand");
        if(!cycle.activeFirst){
            port.complete(up);++clockTick;observe(true);
            check(lane.hasSample()&&!read(),"a completed neutral first report cannot select the backup after resume");
        }
        port.complete(isolationFrame(button));++clockTick;observe(true);
        const auto polls=port.pollCalls;
        observe(false);
        check(read()&&output.pad.wButtons==button&&output.sequence>previousSelection&&port.pollCalls==polls,
            "BUS sees only the new published DOWN without taking the UI read completion");
        previousSelection=output.sequence;
        if(cycle.advanceGeneration){
            port.complete(up);++clockTick;observe(true);
            check(read()&&!output.pad.wButtons&&output.sequence>previousSelection&&fixtureHost==retainedHost,
                "a new UP releases the retained Host after a generation change");
            previousSelection=output.sequence;
        }
    }

    const auto reenterPower=power,reenterSerial=g_sharedPowerSuspendSerial.load(),reenterNotice=g_sleepPowerDispatch.observedSequence();
    const auto reenterBinds=port.bindCalls,reenterDiscarded=port.discardedFrames;
    fixtureFse=false;observe(false);
    check(!read()&&!port.bound()&&port.pending(),"FSE departure retires the current selected sample and starts return");
    fixtureFse=true;observe(true);
    check(!read()&&port.bindCalls==reenterBinds,"same-wake FSE reentry waits for the departing I/O to return");
    port.complete(down);++clockTick;observe(true);
    check(!read()&&port.bindCalls==reenterBinds+1&&port.discardedFrames==reenterDiscarded+1,
        "FSE reentry discards the departed DOWN before opening its fresh read");
    check(g_sharedPowerSuspendSerial==reenterSerial&&g_sleepPowerDispatch.observedSequence()==reenterNotice&&
        fixtureHost==retainedHost&&power==reenterPower,"FSE reentry did not require a sleep, Host change or power generation change");
    port.complete(isolationFrame(XINPUT_GAMEPAD_B));++clockTick;observe(true);
    const auto reenterPolls=port.pollCalls;
    observe(false);
    check(read()&&output.pad.wButtons==XINPUT_GAMEPAD_B&&output.sequence>previousSelection&&port.pollCalls==reenterPolls,
        "BUS can select only the fresh sample after same-wake FSE reentry");
    port.complete(up);++clockTick;observe(true);
    check(read()&&!output.pad.wButtons,"a fresh UP is preserved after FSE reentry");
    check(!read(native)&&!read(),"active XInput takes back selection without reviving the fresh HID cache");
    withdraw();port.complete(up);port.serviceClosing();
    check(port.returned(),"the repeated wakes and FSE reentry return every simulated resource");
}
static void checkOriginalPermitSelection(){
    auto& port=reader.port();
    check(port.returned(),"selection fence starts with no reader debt");
    fixtureFse=true;g_realStickTest.virtualTargetEnabled=false;
    g_win5WakeReaderHost=0;coldHost=0;
    const Epoch slot{power,topology,4,5,0};
    const auto permit=std::make_shared<Permit>(Permit{power,g_msiNativeForegroundEdge.load(),L"root",L"preferred",g_sharedPowerSuspendSerial.load()});
    const auto down=isolationFrame(XINPUT_GAMEPAD_A),up=isolationFrame(0);
    ymcc::commonhid::Sample output;
    const auto select=[&]{return lane.read(slot,sampleReadAllowed(true),{},output,false);};
    const auto bindAndDown=[&]{
        g_controllerIsolationHidPermit.store(permit);
        ++clockTick;observe(true);
        check(port.bound()&&port.pending()&&!select(),"an admitted reader waits for a real report");
        port.complete(down);++clockTick;observe(true);
        check(select()&&output.pad.wButtons==XINPUT_GAMEPAD_A,"current ordinary permit allows YMCC DOWN");
        observe(false);check(select(),"same-permit BUS can still use the published frame");
    };
    for(unsigned boundary=0;boundary<7;++boundary){
        bindAndDown();
        ymccCommonHid::lane.observe(slot,{down.pad,1,clockTick});
        const auto cancels=port.cancelCalls,binds=port.bindCalls,polls=port.pollCalls;
        if(boundary==0)g_controllerIsolationHidPermit.store(nullptr);
        if(boundary==1)++g_msiNativeForegroundEdge;
        if(boundary==2)g_controllerIsolationHidPermit.store(std::make_shared<Permit>(*permit));
        if(boundary==3)g_controllerFrontendIsolationEnabled=false;
        if(boundary==4)++g_inputHostVirtualIntentWriters;
        if(boundary==5)g_msiNativeForegroundVirtualYieldPending=true;
        if(boundary==6)g_realStickTest.virtualTargetEnabled=true;
        check(!select(),"late ordinary permit withdrawal, replacement or owner change must fence cached DOWN");
        check(!haveKey&&!lane.hasSample()&&!ymccCommonHid::lane.hasSample(),"fenced DOWN retires both direct and prior Raw input");
        check(port.cancelCalls==cancels+1&&port.pending()&&port.bindCalls==binds&&port.pollCalls==polls,
            "late fence asks for return once without completing or reopening the read");
        port.complete(down);g_controllerIsolationHidPermit.store(nullptr);observe(false);
        check(port.returned()&&!select(),"old terminal DOWN is discarded at ordinary permit return");
        g_msiNativeForegroundEdge.store(permit->edge);
        g_controllerFrontendIsolationEnabled=true;g_inputHostVirtualIntentWriters=0;
        g_msiNativeForegroundVirtualYieldPending=false;g_realStickTest.virtualTargetEnabled=false;
    }
    bindAndDown();port.complete(down);
    const auto priorBinds=port.bindCalls,priorCancels=port.cancelCalls;
    port.duringPoll=[] {
        const auto old=g_controllerIsolationHidPermit.load();
        g_controllerIsolationHidPermit.store(std::make_shared<Permit>(*old));
    };
    ++clockTick;observe(true);
    check(!select()&&!haveKey&&port.pending()&&port.cancelCalls==priorCancels+1,
        "same-key replacement during completion cannot publish the old report");
    ++clockTick;observe(true);
    check(!select()&&port.bindCalls==priorBinds,"current new permit cannot rebind until old cancellation is terminal");
    port.complete(down);++clockTick;observe(true);
    check(!select()&&port.pending()&&port.bindCalls==priorBinds+1,"new permit waits for its own first report even after old DOWN completes");
    port.complete(up);++clockTick;observe(true);
    check(select()&&!output.pad.wButtons,"unchanged ordinary permit keeps a real UP");
    g_controllerIsolationHidPermit.store(nullptr);observe(false);
    port.complete(up);observe(false);
    check(port.returned(),"ordinary permit fixture returns all simulated reader resources");
}
static void checkPendingReader(){
    const auto permit=std::make_shared<Permit>(Permit{power,2,L"root",L"preferred",7});
    g_controllerIsolationHidPermit.store(permit);
    auto& port=reader.port();
    observe(true);
    port.complete(isolationFrame(XINPUT_GAMEPAD_A));++clockTick;observe(true);
    check(lane.hasSample()&&port.bound()&&port.pending(),"fixture reached a bound Win5 isolation reader with published DOWN");
    const auto beforePolls=port.pollCalls,beforeBegins=port.beginCalls;
    const Epoch slot{power,topology,4,5,0};
    const auto oldDown=ymcc::commonhid::Sample{isolationFrame(XINPUT_GAMEPAD_A).pad,1,clockTick};
    ymccCommonHid::lane.observe(slot,oldDown);
    beginQuery();observe(false);observe(true);
    check(haveKey&&port.bound()&&port.pending()&&!port.cancelCalls&&!lane.hasSample()&&retiredSamples==1&&
        port.pollCalls==beforePolls&&port.beginCalls==beforeBegins,"unclassified suspend retired the original Win5 HID read or continued reading");
    check(!sampleReadAllowed(true)&&!ymccCommonHid::lane.hasSample(),"pending notification allowed Raw or the direct cached DOWN");
    port.complete(isolationFrame(XINPUT_GAMEPAD_A));
    cancelQuery();observe(true);
    check(!lane.hasSample()&&!sampleReadAllowed(true)&&port.bindCalls==1&&port.beginCalls==beforeBegins+1&&
        port.discardedFrames==1&&port.readCancelRequests==0,
        "cancelled notification reused an old report or reopened the same handle");
    port.complete(isolationFrame(0));++clockTick;observe(true);
    ymcc::commonhid::Sample selected;
    check(lane.read(slot,sampleReadAllowed(true),{},selected,false)&&selected.pad.wButtons==0&&
        port.bindCalls==1&&port.cancelCalls==0,"fresh UP did not recover on the original handle");
    beginQuery();observe(false);
    cancelQuery();observe(true);observe(true);
    const auto beginsDuringDrain=port.beginCalls;
    check(!sampleReadAllowed(true)&&port.readCancelRequests==1&&port.pending(),"restart did not request one read cancellation");
    beginQuery();observe(true);
    cancelQuery();observe(true);
    check(port.beginCalls==beginsDuringDrain&&port.readCancelRequests==1,"overlapping query duplicated a read or cancellation before terminal");
    port.fail();observe(true);
    check(port.beginCalls==beginsDuringDrain+1&&port.bindCalls==1&&!sampleReadAllowed(true),"terminal cancellation did not restart on the original handle");
    port.complete(isolationFrame(0));++clockTick;observe(true);
    check(sampleReadAllowed(true)&&lane.hasSample(),"fresh receipt did not reopen arbitration");
    for(unsigned boundary=0;boundary<9;++boundary){
        const auto beforeCancel=port.cancelCalls;
        beginQuery();
        if(boundary==0)++g_sharedPowerSuspendSerial;
        if(boundary==1)virtualPriority=true;
        if(boundary==2)uiOwned=false;
        if(boundary==3)g_hardwareWriteGate=false;
        if(boundary==4)++g_msiNativeForegroundEdge;
        if(boundary==5)++topology;
        if(boundary==6)g_controllerIsolationHidPermit.store({});
        if(boundary==7)g_realStickTest.virtualTargetEnabled=true;
        if(boundary==8)g_powerLifecycle=PowerLifecycle::Suspended;
        observe(false);
        check(!haveKey&&!lane.hasSample()&&port.cancelCalls==beforeCancel+1&&!port.bound(),
            "real boundary did not retire the read while notification was pending");
        port.complete(isolationFrame(XINPUT_GAMEPAD_A));observe(false);
        check(port.returned()&&!lane.hasSample()&&!haveKey,"terminal cancellation did not discard the retired frame or reopened while pending");
        cancelQuery();g_sharedPowerSuspendSerial=7;virtualPriority=false;
        uiOwned=true;g_hardwareWriteGate=true;g_msiNativeForegroundEdge=2;topology=3;
        g_controllerIsolationHidPermit.store(permit);g_realStickTest.virtualTargetEnabled=false;
        g_powerLifecycle=PowerLifecycle::Ready;
        observe(true);
        port.complete(isolationFrame(0));++clockTick;observe(true);
        check(port.bound()&&lane.hasSample(),"new read did not re-enter with current readiness");
    }
    withdraw();port.complete(isolationFrame(0));port.serviceClosing();
    check(port.returned(),"fixture retained a Win5 HID resource");
}
static void checkCoalescedReader(){
    g_controllerIsolationHidPermit.store(std::make_shared<Permit>(Permit{power,2,L"root",L"preferred",7}));
    auto& port=reader.port();
    const Epoch slot{power,topology,4,5,0};
    ymcc::commonhid::Sample selected;
    const auto oldFrame=isolationFrame(XINPUT_GAMEPAD_A);
    observe(true);
    port.complete(isolationFrame(0));++clockTick;observe(true);
    check(lane.read(slot,sampleReadAllowed(true),{},selected,false)&&port.bound(),"fixture reached the admitted reader");
    const auto sleepBefore=g_sleepPowerDispatch.observedSleepBoundarySequence();
    port.complete(oldFrame);
    ymccCommonHid::lane.observe(slot,{oldFrame.pad,1,clockTick});
    coalesceQuery();
    check(!g_sleepPowerDispatch.pendingSuspend()&&g_sleepPowerDispatch.observedSleepBoundarySequence()>sleepBefore&&
        g_sharedPowerSuspendSerial==7,"both notifications finished before polling without changing the accepted sleep serial");
    observe(true);
    check(!lane.hasSample()&&!ymccCommonHid::lane.hasSample()&&!sampleReadAllowed(true)&&port.discardedFrames==1&&
        port.bindCalls==1&&port.cancelCalls==0,"coalesced query published the report or kept cached input across the observed sleep boundary");
    port.complete(isolationFrame(0));++clockTick;observe(true);
    check(lane.read(slot,sampleReadAllowed(true),{},selected,false)&&!selected.pad.wButtons&&port.bindCalls==1,
        "same handle did not accept a fresh neutral report after the coalesced query");
    port.complete(oldFrame);port.duringPoll=coalesceQuery;++clockTick;observe(true);
    check(!lane.hasSample()&&!sampleReadAllowed(true)&&port.bound()&&port.bindCalls==1,
        "a query coalesced inside the read returned the old DOWN or reopened the device");
    port.complete(oldFrame);++clockTick;observe(true);
    check(!lane.hasSample()&&port.discardedFrames==2,"replacement read launched before rechecking the boundary returned its crossed frame");
    port.complete(isolationFrame(0));++clockTick;observe(true);
    check(lane.read(slot,sampleReadAllowed(true),{},selected,false)&&!selected.pad.wButtons&&port.bindCalls==1,
        "normal sampling did not recover on the original reader");
    port.complete(oldFrame);++clockTick;observe(true);
    const auto beforeSelectionRetirements=retiredSamples;
    coalesceQuery();
    check(!sampleReadAllowed(true)&&!lane.hasSample()&&retiredSamples==beforeSelectionRetirements+1&&port.bound(),
        "query after observation must retire the direct sample before it can bypass the UI release handoff");
    g_msiNativeForegroundVirtualYieldPending=true;coalesceQuery();observe(false);
    check(!haveKey&&!lane.hasSample()&&!port.bound()&&port.cancelCalls==1,
        "coalesced notification must not retain the reader against virtual priority");
    port.complete(oldFrame);observe(false);
    check(port.returned()&&!lane.hasSample(),"virtual yield leaked the retiring terminal frame");
}
static void checkFirstReportReader(){
    g_controllerIsolationHidPermit.store(std::make_shared<Permit>(Permit{power,2,L"root",L"preferred",7}));
    auto& port=reader.port();
    const Epoch slot{power,topology,4,5,0};
    ymcc::commonhid::Sample selected;
    port.duringBegin=[](IsolationFakePort& pending){pending.complete(isolationFrame(XINPUT_GAMEPAD_A));};
    observe(true);
    check(lane.read(slot,sampleReadAllowed(true),{},selected,false)&&selected.pad.wButtons==XINPUT_GAMEPAD_A&&
        port.beginCalls==2&&port.deliveredFrames==1,"ready first report must reach YMCC in its first evaluation");
    withdraw();port.complete(isolationFrame(0));port.serviceClosing();
    port.duringBegin=[](IsolationFakePort& pending){
        coalesceQuery();pending.complete(isolationFrame(XINPUT_GAMEPAD_A));
    };
    ++clockTick;observe(true);
    check(!lane.hasSample()&&!sampleReadAllowed(true)&&port.bound()&&port.deliveredFrames==2,
        "same-evaluation acquisition must discard a report that crossed a sleep notification");
    port.complete(isolationFrame(XINPUT_GAMEPAD_A));
    port.duringBegin=[](IsolationFakePort& pending){pending.complete(isolationFrame(0));};
    ++clockTick;observe(true);
    check(lane.read(slot,sampleReadAllowed(true),{},selected,false)&&!selected.pad.wButtons&&port.bindCalls==2&&
        port.discardedFrames==2,"first fresh neutral report after draining must win on the same handle");
    withdraw();port.complete(isolationFrame(0));port.serviceClosing();
    check(port.returned(),"fast first read still returns its original resources");
}
#endif
}
#endif
static void checkIsolationHidReader(){
    using namespace ymcc::isolationhid;
    using Frame=ymcc::controllerhid::Frame;
    using TestReader=Reader<IsolationFakePort>;
    Key key;key.power=1;key.edge=9;key.topology=2;key.identity=3;key.occupant=4;key.slot=0;
    key.root=L"USB\\exact-selected-root";key.preferredPath=L"\\\\?\\hid#exact-selected-collection";
    key.slotPath=L"\\\\?\\usb#exact-selected-source";
    const Permit permit{key.power,key.edge,key.root,key.preferredPath};
    Scene scene;scene.xboxFse=scene.originalIsolation=scene.physicalSource=scene.virtualOff=scene.powerReady=true;
    scene.power=key.power;scene.edge=key.edge;
    check(admitted(permit,scene),"FSE original isolation admits exact physical virtual-OFF Ready scene");
    const auto rejectScene=[&](const Permit& rejectedPermit,const Scene& rejectedScene,const char* message){
        check(!admitted(rejectedPermit,rejectedScene),message);
        TestReader reader;Frame frame;std::uint64_t sequence=0,observedTick=0;
        check(!reader.read(admitted(rejectedPermit,rejectedScene)?&key:nullptr,100,frame,sequence,observedTick),"denied scene cannot return a frame");
        check(reader.port().bindCalls==0&&reader.port().beginCalls==0&&reader.port().pollCalls==0&&reader.port().returned(),"denied scene never opens or starts a device");
    };
    auto rejectedScene=scene;rejectedScene.xboxFse=false;rejectScene(permit,rejectedScene,"non-FSE retains original input route");
    rejectedScene=scene;rejectedScene.originalIsolation=false;rejectScene(permit,rejectedScene,"isolation OFF excluded");
    rejectedScene=scene;rejectedScene.physicalSource=false;rejectScene(permit,rejectedScene,"unproven physical source excluded");
    rejectedScene=scene;rejectedScene.virtualOff=false;rejectScene(permit,rejectedScene,"virtual ON has priority over isolation reader");
    rejectedScene=scene;rejectedScene.powerReady=false;rejectScene(permit,rejectedScene,"not Ready excluded");
    rejectedScene=scene;rejectedScene.stopping=true;rejectScene(permit,rejectedScene,"exit fence excluded");
    rejectedScene=scene;rejectedScene.higherPriority=true;rejectScene(permit,rejectedScene,"higher-priority recovery excludes isolation reader");
    rejectedScene=scene;++rejectedScene.power;rejectScene(permit,rejectedScene,"different power generation excluded");
    rejectedScene=scene;++rejectedScene.edge;rejectScene(permit,rejectedScene,"different foreground edge excluded");
    auto rejectedPermit=permit;rejectedPermit.power=0;rejectScene(rejectedPermit,scene,"zero permit power excluded");
    rejectedPermit=permit;rejectedPermit.edge=0;rejectScene(rejectedPermit,scene,"zero permit edge excluded");
    rejectedPermit=permit;rejectedPermit.root.clear();rejectScene(rejectedPermit,scene,"empty physical root excluded");
    {
        TestReader reader;auto& port=reader.port();Frame frame;std::uint64_t sequence=0,observedTick=0;
        check(!reader.read(&key,100,frame,sequence,observedTick)&&port.bindCalls==1&&port.beginCalls==1&&port.pending(),"first read binds and begins without inventing a sample");
        for(const auto now:{101ull,120ull,1000ull}){
            check(!reader.read(&key,now,frame,sequence,observedTick)&&port.beginCalls==1&&port.deliveredFrames==0,"pending read is not restarted or counted as a report");
        }
        port.complete(isolationFrame(XINPUT_GAMEPAD_A));
        check(reader.read(&key,1010,frame,sequence,observedTick)&&frame.pad.wButtons==XINPUT_GAMEPAD_A&&sequence==1&&observedTick==1010,"actual DOWN completion publishes its sequence and observation time");
        const auto downSequence=sequence,downTick=observedTick;
        check(port.beginCalls==2&&port.pending(),"completed read rearms exactly one successor");
        for(const auto now:{1020ull,1030ull,5000ull}){
            check(reader.read(&key,now,frame,sequence,observedTick)&&frame.pad.wButtons==XINPUT_GAMEPAD_A&&sequence==downSequence&&observedTick==downTick,"held cache does not become a new report or refresh its timestamp");
            check(port.beginCalls==2&&port.deliveredFrames==1,"held cache does not begin another pending read");
        }
        port.complete(isolationFrame(0));
        check(reader.read(&key,5010,frame,sequence,observedTick)&&frame.pad.wButtons==0&&frame.pad.sThumbLX==0&&sequence==downSequence+1&&observedTick==5010,"real neutral UP replaces held DOWN with a new actual report");
        const auto upSequence=sequence,upTick=observedTick;
        check(reader.read(&key,5020,frame,sequence,observedTick)&&frame.pad.wButtons==0&&sequence==upSequence&&observedTick==upTick,"cached neutral UP also keeps its original report identity");
        port.fail();
        check(!reader.read(&key,5030,frame,sequence,observedTick)&&port.returned(),"failed read revokes held sample and returns completed resources");
        check(!reader.read(&key,5040,frame,sequence,observedTick),"a rebound pending read cannot reuse a pre-failure sample");
        port.fail();check(reader.retire()&&port.returned(),"rebound reader retires after cancellation completion");
    }
    {
        TestReader reader;auto& port=reader.port();port.beginAllowed=false;
        Frame frame;std::uint64_t sequence=0,observedTick=0;
        check(!reader.read(&key,100,frame,sequence,observedTick)&&port.beginCalls==1&&port.returned(),"begin failure does not publish or retain an unstarted read");
    }
    std::vector<std::pair<Key,const char*>> changedKeys;
    const auto addKey=[&](auto change,const char* label){auto changed=key;change(changed);changedKeys.emplace_back(std::move(changed),label);};
    addKey([](Key& changed){++changed.topology;},"topology change revokes old sample");
    addKey([](Key& changed){++changed.identity;},"identity change revokes old sample");
    addKey([](Key& changed){++changed.occupant;},"occupant change revokes old sample");
    addKey([](Key& changed){changed.slot=1;},"slot change revokes old sample");
    addKey([](Key& changed){++changed.edge;},"edge change revokes old sample");
    addKey([](Key& changed){++changed.power;},"power change revokes old sample");
    addKey([](Key& changed){changed.root+=L"-new";},"physical root change revokes old sample");
    addKey([](Key& changed){changed.slotPath+=L"-new";},"exact slot path change revokes old sample");
    addKey([](Key& changed){changed.preferredPath+=L"-new";},"preferred collection change revokes old sample");
    for(const auto& [changed,label]:changedKeys){
        TestReader reader;auto& port=reader.port();Frame frame;std::uint64_t sequence=0,observedTick=0;
        check(!reader.read(&key,100,frame,sequence,observedTick),"generation test starts with a pending read");
        port.complete(isolationFrame(XINPUT_GAMEPAD_A));
        check(reader.read(&key,110,frame,sequence,observedTick)&&frame.pad.wButtons==XINPUT_GAMEPAD_A,"generation test holds old physical sample");
        const auto oldSequence=sequence;
        check(!reader.read(&changed,120,frame,sequence,observedTick),label);
        check(port.bindCalls==1&&port.beginCalls==2&&port.cancelCalls==1&&port.pending()&&!port.returned(),"generation change cannot rebind before cancellation completes");
        check(!reader.read(&changed,125,frame,sequence,observedTick)&&port.bindCalls==1&&port.cancelCalls==1,"repeated new key cannot duplicate close or bind while draining");
        port.complete(isolationFrame(XINPUT_GAMEPAD_X));
        check(!reader.read(&changed,130,frame,sequence,observedTick)&&port.bindCalls==2&&port.bindKeys.back()==changed,"late old report is drained before exact new-key bind");
        check(port.discardedFrames==1&&port.deliveredFrames==1&&port.beginCalls==3,"cancelled late report never reaches sample lane");
        port.complete(isolationFrame(XINPUT_GAMEPAD_B));
        check(reader.read(&changed,140,frame,sequence,observedTick)&&frame.pad.wButtons==XINPUT_GAMEPAD_B&&sequence==oldSequence+1&&observedTick==140,"new generation publishes only its own actual completion");
        port.fail();check(reader.retire()&&port.returned(),"generation test returns its final pending read");
    }
    {
        TestReader reader;auto& port=reader.port();Frame frame;std::uint64_t sequence=0,observedTick=0;
        check(!reader.read(&key,100,frame,sequence,observedTick),"scene exit test starts reader");
        port.complete(isolationFrame(XINPUT_GAMEPAD_A));
        check(reader.read(&key,110,frame,sequence,observedTick),"scene exit test has an admitted sample");
        auto outside=scene;outside.xboxFse=false;
        check(!reader.read(admitted(permit,outside)?&key:nullptr,120,frame,sequence,observedTick)&&port.cancelCalls==1,"leaving FSE immediately withdraws the admitted sample");
        port.complete(isolationFrame(XINPUT_GAMEPAD_B));
        check(!reader.read(admitted(permit,outside)?&key:nullptr,130,frame,sequence,observedTick)&&port.returned()&&port.discardedFrames==1&&port.bindCalls==1,"non-FSE drains late input without opening another device");
    }
    {
        TestReader reader;auto& port=reader.port();Frame frame;std::uint64_t sequence=0,observedTick=0;
        check(!reader.read(&key,100,frame,sequence,observedTick),"exit test starts one pending operation");
        check(!reader.retire()&&!port.returned()&&port.cancelCalls==1,"exit retains pending resources until actual completion");
        check(!reader.retire()&&port.cancelCalls==1&&port.bindCalls==1,"repeated exit does not duplicate cancellation or reopen a device");
        port.fail();check(reader.retire()&&port.returned(),"exit returns resources after cancelled I/O completes");
        check(reader.retire()&&port.returned()&&port.bindCalls==1,"completed exit remains idempotent");
    }
    {
        TestReader reader;auto& port=reader.port();port.bindAllowed=false;
        Frame frame;std::uint64_t sequence=0,observedTick=0;unsigned attempts=0;
        for(const auto now:{100ull,350ull,600ull,850ull}){
            ++attempts;
            check(!reader.read(&key,now,frame,sequence,observedTick)&&port.bindCalls==attempts,"failed bind consumes one of four attempts at the 250ms boundary");
            for(const auto beforeRetry:{now+1,now+249}){
                check(!reader.read(&key,beforeRetry,frame,sequence,observedTick)&&port.bindCalls==attempts,"failed bind cannot retry inside its 250ms interval");
            }
        }
        for(const auto now:{1100ull,10000ull,100000ull}){
            check(!reader.read(&key,now,frame,sequence,observedTick)&&port.bindCalls==4&&port.beginCalls==0,"same key never retries after four failed binds");
        }
        auto changed=key;++changed.identity;
        for(const auto now:{100001ull,100251ull,100501ull,100751ull}){
            ++attempts;
            check(!reader.read(&changed,now,frame,sequence,observedTick)&&port.bindCalls==attempts&&port.bindKeys.back()==changed,"new exact key receives its own bounded bind admission");
            check(!reader.read(&changed,now+249,frame,sequence,observedTick)&&port.bindCalls==attempts,"new key also obeys the 250ms retry interval");
        }
        check(!reader.read(&changed,200000,frame,sequence,observedTick)&&port.bindCalls==8,"new key budget is bounded independently");
        check(reader.retire()&&port.returned(),"failed bind path retains no device resources");
    }
    std::vector<std::pair<Key,const char*>> invalidKeys;
    const auto addInvalid=[&](auto change,const char* label){auto invalid=key;change(invalid);invalidKeys.emplace_back(std::move(invalid),label);};
    addInvalid([](Key& invalid){invalid.power=0;},"zero key power rejected");
    addInvalid([](Key& invalid){invalid.edge=0;},"zero key edge rejected");
    addInvalid([](Key& invalid){invalid.topology=0;},"zero key topology rejected");
    addInvalid([](Key& invalid){invalid.identity=0;},"zero key identity rejected");
    addInvalid([](Key& invalid){invalid.occupant=0;},"zero key occupant rejected");
    addInvalid([](Key& invalid){invalid.slot=4;},"out-of-range key slot rejected");
    addInvalid([](Key& invalid){invalid.slot=~0u;},"large out-of-range key slot rejected");
    addInvalid([](Key& invalid){invalid.root.clear();},"empty key root rejected");
    addInvalid([](Key& invalid){invalid.slotPath.clear();},"empty key slot path rejected");
    for(const auto& [invalid,label]:invalidKeys){
        TestReader reader;auto& port=reader.port();Frame frame;std::uint64_t sequence=0,observedTick=0;
        check(!reader.read(&invalid,100,frame,sequence,observedTick),label);
        check(port.bindCalls==0&&port.beginCalls==0&&port.pollCalls==0&&port.returned(),"invalid key cannot open or poll a device");
        check(!reader.read(&key,110,frame,sequence,observedTick),"valid key may enter after an invalid key was refused");
        port.complete(isolationFrame(XINPUT_GAMEPAD_A));
        check(reader.read(&key,120,frame,sequence,observedTick),"invalid key retirement test holds a valid prior sample");
        check(!reader.read(&invalid,130,frame,sequence,observedTick)&&port.cancelCalls==1&&port.bindCalls==1,"invalid key revokes a prior valid held sample without rebinding");
        port.complete(isolationFrame(XINPUT_GAMEPAD_X));
        check(!reader.read(&invalid,140,frame,sequence,observedTick)&&port.discardedFrames==1&&port.returned()&&port.bindCalls==1,"invalid key cannot revive a cancelled late sample");
    }
}
int main(int argc,char** argv)try {
    if(argc>1){
        if(argc==3&&std::string_view(argv[1])=="--overlay-settings-cost"){
            std::cout<<backgroundUiCost(argv[2]).dump()<<'\n';return 0;
        }
#if defined(YMCC_ISOLATION_HID_PORT_INCLUDE)
        if(argc==2&&std::string_view(argv[1])=="--isolation-hid-idle-withdrawal"){
            isolationPortTest::checkIdleWithdrawal();
            std::cout<<json{{"checks",checks},{"scope","production Port idle withdrawal with fake system APIs"},{"physicalInput",false}}.dump()<<'\n';return 0;
        }
#endif
#if defined(YMCC_ISOLATION_HID_OBSERVE_INCLUDE)
#if defined(YMCC_ISOLATION_HID_PERMIT_PORT)
#if defined(YMCC_ISOLATION_HID_RAW_BATCH_INCLUDE)
        if(argc==2&&std::string_view(argv[1])=="--isolation-hid-raw-batch"){
            pendingIsolationReader::checkRawBatchRetirement();
            std::cout<<json{{"checks",checks},{"scope","production read, Raw batch and release guard with simulated input"},{"physicalInput",false}}.dump()<<'\n';return 0;
        }
#endif
        if(argc==2&&std::string_view(argv[1])=="--isolation-hid-permit-port"){
            pendingIsolationReader::checkActualPermitPort();
            std::cout<<json{{"checks",checks},{"scope","production permit, Windows Port, OEM completion and HID decode with fake system APIs"},{"physicalInput",false}}.dump()<<'\n';return 0;
        }
#else
        if(argc==2&&(std::string_view(argv[1])=="--isolation-hid-pending-reader" ||
                     std::string_view(argv[1])=="--isolation-hid-coalesced-reader" ||
                     std::string_view(argv[1])=="--isolation-hid-first-report" ||
                     std::string_view(argv[1])=="--isolation-hid-win5-kept-wake")){
            json combinedSignalCases;
            if(std::string_view(argv[1])=="--isolation-hid-pending-reader")pendingIsolationReader::checkPendingReader();
            else if(std::string_view(argv[1])=="--isolation-hid-coalesced-reader")pendingIsolationReader::checkCoalescedReader();
            else if(std::string_view(argv[1])=="--isolation-hid-first-report")pendingIsolationReader::checkFirstReportReader();
            else {
                pendingIsolationReader::checkWin5WakeReader();
                pendingIsolationReader::checkColdFseReader();
                pendingIsolationReader::checkCachedRawSticks();
#if defined(YMCC_ISOLATION_HID_RAW_FENCE_INCLUDE)
                pendingIsolationReader::checkCombinedTriggers();
                combinedSignalCases=pendingIsolationReader::checkCombinedSignalLayout();
#if __has_include("rog-read.inc")
                pendingIsolationReader::checkRogManualFseReader();
#endif
#endif
                pendingIsolationReader::checkOriginalPermitSelection();
            }
            json result{{"checks",checks},{"scope","actual isolation reader observation and shared dispatch with fake HID I/O"},{"physicalInput",false}};
            if(std::string_view(argv[1])=="--isolation-hid-win5-kept-wake")result["selectedCase"]=argv[1];
            if(!combinedSignalCases.is_null()) {
                result["signalOrder"]={"LX","LY","RX","RY","LT","RT","buttons"};
                result["combinedSignalCases"]=std::move(combinedSignalCases);
            }
            std::cout<<result.dump()<<'\n';return 0;
        }
#endif
#endif
        if(argc!=2||std::string(argv[1])!="--isolation-hid-port")throw std::runtime_error("unknown selftest selection");
#if defined(YMCC_ISOLATION_HID_PORT_INCLUDE)
#if !defined(YMCC_ISOLATION_HID_PORT_R3_ONLY)
        isolationPortTest::checkPort();
#endif
#if defined(YMCC_ISOLATION_HID_PORT_R3)
        isolationPortTest::checkReenumeration();
        isolationPortTest::checkBindLanes();
#endif
#if defined(YMCC_ISOLATION_HID_PORT_R3_ONLY)
        std::cout<<json{{"checks",checks},{"scope","R3 production Port reenumeration and bounded inventory only"},{"fixtureRevision",isolationPortTest::fixtureRevision},{"physicalInput",false},{"original297Executed",false},{"r2PortCasesExecuted",false}}.dump()<<'\n';return 0;
#else
        std::cout<<json{{"checks",checks},{"scope","mechanically extracted production Windows Port, OEM lifecycle and Device with explicit fake system APIs"},{"physicalInput",false},{"original297Executed",false},{"fixedBoundaries",{"completed-UP-delivered-once-on-next-begin-failure","allocation-exceptions-close-and-recover","actual-retirement-clears-Raw-and-UI-handoff-clears-Background"}},{"allocationFaultInjected",true}}.dump()<<'\n';return 0;
#endif
#else
        throw std::runtime_error("Windows Port selection requires mechanically extracted source include pins");
#endif
    }
    using namespace ymccBackgroundUi;
    enabled=false;
    check(!eligible()&&overlaySettingsReads==1&&!platformReads,"cold disabled route keeps original refresh order");
    enabled=true;fse=false;
    check(!eligible()&&overlaySettingsReads==2&&platformReads==1,"cold inactive route samples settings and platform once");
    for(unsigned i=0;i<32;++i)check(!eligible(),"hot inactive route stays denied");
    check(overlaySettingsReads==2&&platformReads==1,"hot denial eliminates repeated settings and platform calls");
    const auto sampled=backgroundUiTick;
    check(!freshInactiveFse(sampled-1),"rolling back clock does not authorize reuse");
    backgroundUiTick=sampled+999;
    check(!eligible()&&overlaySettingsReads==2&&platformReads==1,"hot denial still applies just before expiry");
    g_gameOverlay.shown=true;
    check(eligible()&&overlaySettingsReads==3&&platformReads==1,"active overlay reads live settings despite cached inactive FSE");
    enabled=false;
    check(!eligible()&&overlaySettingsReads==4&&platformReads==1,"active overlay still honors settings changes");
    g_gameOverlay.shown=false;enabled=true;fseKnown=false;backgroundUiTick=sampled+1000;
    check(!eligible()&&overlaySettingsReads==5&&platformReads==2,"expired negative keeps the original refresh path");
    check(!freshInactiveFse(backgroundUiTick),"unknown status cannot prove an inactive desktop");
    check(!eligible()&&overlaySettingsReads==6&&platformReads==2,"unknown platform never suppresses the fresh settings read");
    fseKnown=true;fse=true;backgroundUiTick+=1000;
    check(eligible()&&overlaySettingsReads==7&&platformReads==3,"live FSE becomes eligible at the existing expiry");
    g_axisCalibrationXinputKeys[0]=std::make_shared<const std::string>("\\\\?\\usb#actual-selected-source");
    using namespace ymcc::input::identityRefresh;
    g_xinputFeedbackIdentity[0].observe({true,true,false,false,L"actual-selected-source",Kind::Physical,3,3,1,1});
    Epoch e;check(context(e)&&e.slot==0&&e.episode,"actual production context with current physical proof");
    const auto rearm=[&] {reportPower=g_inputCaptureGamepadSnapshot.sharedPower;lane.clear();lane.observe(e,{});XINPUT_GAMEPAD p{};p.wButtons=XINPUT_GAMEPAD_A;lane.observe(e,p);};
    rearm();{BackgroundControllerUiScope scope;check(g_curW==XINPUT_GAMEPAD_A&&g_curPad.wButtons==g_curW,"UI sees raw state");
        check(g_inputCaptureGamepadSnapshot.pad.wButtons==0,"BUS snapshot untouched");}
    check(g_curW==0&&g_curPad.wButtons==0,"original tuple restored at scope exit");
    const auto early=[&] {BackgroundControllerUiScope scope;check(g_curW==XINPUT_GAMEPAD_A,"early return receives raw");return;};
    early();check(!g_curW&&!g_curPad.wButtons,"early return restores original tuple");
    try{BackgroundControllerUiScope scope;throw 5;}catch(int){}
    check(!g_curW&&!g_curPad.wButtons,"exception restores original tuple");
    g_curPad.bLeftTrigger=24;g_curPad.bRightTrigger=88;
    {BackgroundControllerUiScope scope;check(g_curPad.bLeftTrigger==24&&g_curPad.bRightTrigger==88,"native triggers survive override");}
    check(g_curPad.bLeftTrigger==24&&g_curPad.bRightTrigger==88,"native triggers restored");g_curPad={};
    enabled=false;{BackgroundControllerUiScope scope;check(!g_curW&&!lane.hasSample(),"old presentation route never consumes fallback");}enabled=true;
    check(g_inputReleaseRequired&&g_gamepadAxisNeutralAdmissionRequired,"retiring raw lane uses original neutral handoff guards");
    g_inputReleaseRequired=false;g_gamepadAxisNeutralAdmissionRequired=false;rearm();
    {BackgroundControllerUiScope scope(true);check(g_curW==XINPUT_GAMEPAD_A&&g_curPad.wButtons==g_curW,"explicit allow keeps original Raw UI override");}
    check(!g_curW&&!g_curPad.wButtons,"explicit allow restores the original neutral tuple");
    {BackgroundControllerUiScope scope(false);
        check(!g_curW&&!g_curPad.wButtons,"disallowed old Raw held DOWN cannot overwrite current direct neutral UP");
        check(!lane.hasSample(),"disallow retires the old Raw UI lane");
        check(!g_inputCaptureGamepadSnapshot.pad.wButtons&&g_inputCaptureGamepadSnapshot.commonHidReportSequence==0,"scope admission neither changes BUS data nor labels direct input as Raw");}
    check(!g_curW&&!g_curPad.wButtons,"disallow restores the original neutral tuple");
    check(g_inputReleaseRequired&&g_gamepadAxisNeutralAdmissionRequired,"disallow preserves original release and axis-neutral retirement barriers");
    rearm();{BackgroundControllerUiScope scope(true);check(g_curW==XINPUT_GAMEPAD_A,"explicit allow can rearm the original Raw UI route");}
    g_curW=XINPUT_GAMEPAD_B;g_curPad.wButtons=g_curW;g_curPad.sThumbLX=17000;g_curPad.bLeftTrigger=37;g_curPad.bRightTrigger=91;
    {BackgroundControllerUiScope scope(false);
        check(g_curW==XINPUT_GAMEPAD_B&&g_curPad.wButtons==XINPUT_GAMEPAD_B&&g_curPad.sThumbLX==17000,"disallow preserves the current nonneutral source tuple instead of old Raw DOWN");
        check(g_curPad.bLeftTrigger==37&&g_curPad.bRightTrigger==91,"disallow preserves current independent trigger values");}
    check(g_curW==XINPUT_GAMEPAD_B&&g_curPad.wButtons==XINPUT_GAMEPAD_B&&g_curPad.sThumbLX==17000&&g_curPad.bLeftTrigger==37&&g_curPad.bRightTrigger==91,"disallow scope exit restores the exact current source tuple");
    g_curW=0;g_curPad={};rearm();
    {BackgroundControllerUiScope scope;check(g_curW==XINPUT_GAMEPAD_A&&g_curPad.wButtons==g_curW,"default admission still permits the original non-direct Raw UI route");}
    check(!g_curW&&!g_curPad.wButtons,"default admission still restores the original tuple");
    rearm();g_xinputVirtualEndpointMask=1;check(!context(e),"virtual endpoint excluded");g_xinputVirtualEndpointMask=0;
    g_xinputSlotUnknownMask=1;check(!context(e),"unknown endpoint excluded");g_xinputSlotUnknownMask=0;
    g_xinputSlotReprobeMask=1;check(!context(e),"reprobe pending excluded");g_xinputSlotReprobeMask=0;
    g_xinputSlotIdentityResolvedEpoch[0]=2;check(!context(e),"old slot identity excluded");g_xinputSlotIdentityResolvedEpoch[0]=3;
    g_xinputPhysicalSourceLocked=true;g_xinputPhysicalSourceMask=2;check(!context(e),"other pinned controller excluded");g_xinputPhysicalSourceMask=1;
    g_padConnected=false;check(!context(e),"disconnected excluded");g_padConnected=true;
    g_inputCaptureGamepadSnapshot.inputSource="msi-dinput";check(!context(e),"other physical source owner excluded");g_inputCaptureGamepadSnapshot.inputSource="xinput";
    g_powerLifecycle=PowerLifecycle::Suspended;check(!context(e),"sleep excluded");g_powerLifecycle=PowerLifecycle::Ready;
    ++power;check(!context(e),"old power snapshot excluded");--power;
    ++g_xinputTopologyEpoch;check(!context(e),"old topology snapshot excluded");--g_xinputTopologyEpoch;
    g_inputCaptureGamepadSnapshot.readContextStable=false;check(!context(e),"unstable read excluded");g_inputCaptureGamepadSnapshot.readContextStable=true;
    check(context(e),"context restored");rearm();
    ++backgroundUiPower.publicationRevision;
    g_inputCaptureGamepadSnapshot.sharedPower=backgroundUiPower;
    {BackgroundControllerUiScope scope;
        check(scope.substituted()&&scope.power().publicationRevision==1,"diagnostic publication preserves original held HID scope");}
    cacheEpoch=e;
    ++backgroundUiPower.observedNotificationSequence;
    check(!context(e),"a physical snapshot from before notification cannot authorize Raw capture");
    g_inputCaptureGamepadSnapshot.sharedPower=backgroundUiPower;
    {BackgroundControllerUiScope scope;
        check(!scope.substituted()&&!lane.hasSample(),"new same-generation notification retires cached HID input");}
    check(context(e),"context after notification");
    RAWINPUT delayed{};
    delayed.header.dwType=RIM_TYPEHID;
    delayed.header.dwSize=sizeof(delayed);
    delayed.header.hDevice=reinterpret_cast<HANDLE>(std::uintptr_t{42});
    delayed.data.hid.dwSizeHid=15;
    delayed.data.hid.dwCount=1;
    backgroundUiMessageTick=static_cast<LONG>(backgroundUiTick-1);
    check(!backgroundControllerUiCapture(&delayed,sizeof(delayed))&&devices.empty()&&evaluations==0,
        "Raw packet queued before the new notification is rejected before device lookup");
    rearm();invalidate();check(!lane.hasSample()&&devices.empty(),"device event clears cache and held state");
    RAWINPUT raw{};raw.header.dwType=RIM_TYPEHID;raw.header.dwSize=sizeof(raw);raw.data.hid.dwSizeHid=15;
    check(!backgroundControllerUiCapture(&raw,sizeof(raw)),"zero report count rejected");raw.data.hid.dwCount=0xffffffffu;
    check(!backgroundControllerUiCapture(&raw,sizeof(raw)),"overflow count rejected");raw.data.hid.dwCount=1;
    check(!backgroundControllerUiCapture(&raw,1),"truncated packet rejected");
    check(!backgroundControllerUiCapture(nullptr,0),"null packet rejected");
    check(context(e),"physical context before malformed packet");rearm();
    boundDevice=reinterpret_cast<HANDLE>(std::uintptr_t{1});raw.header.hDevice=reinterpret_cast<HANDLE>(std::uintptr_t{2});raw.data.hid.dwCount=0;
    check(!backgroundControllerUiCapture(&raw,sizeof(raw))&&lane.hasSample(),"other device's malformed report cannot clear selected input");
    raw.header.hDevice=boundDevice;
    check(!backgroundControllerUiCapture(&raw,sizeof(raw))&&!lane.hasSample(),"malformed selected release clears held state");
    invalidate();check(!boundDevice,"device boundary clears exact raw collection binding");
    check(!sameXusbSource(L"not-an-interface",L"not-a-controller"),"unresolved physical binding rejected");
    check(evaluations==0,"invalid reports do not create semantic callbacks");
    checkIsolationHidReader();
    checkCommonHidLane();
    std::cout<<json{{"checks",checks},{"scope","production runtime context, scoped override, packet rejection, isolation HID Reader with FakePort and common HID Lane authority"},
        {"physicalInput",false},{"busSnapshotUnchanged",true}}.dump()<<'\n';return 0;
}catch(const std::exception& e){std::cerr<<"FAIL "<<e.what()<<'\n';return 1;}
