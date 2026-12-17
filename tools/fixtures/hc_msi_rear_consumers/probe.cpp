#include <algorithm>
#include <array>
#include <atomic>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <iostream>
#include <map>
#include <stdexcept>
#include <string>
#include <vector>
#include "json.hpp"
#include "HcControllerConfigurationCapabilityCatalog.h"
#include "msi_rear_sd_preparation_receipt.h"
#include "msi_blocked_start_preparation.h"
#include "msi_native_rear_keyboard.h"
using json=nlohmann::json;using BYTE=unsigned char;using DWORD=uint32_t;using USHORT=uint16_t;using BOOL=int;using HANDLE=int;using HDEVINFO=int;using GUID=int;
constexpr int INVALID_HANDLE_VALUE=-1,DIGCF_PRESENT=1,DIGCF_DEVICEINTERFACE=2,GENERIC_READ=1,GENERIC_WRITE=2,FILE_SHARE_READ=1,FILE_SHARE_WRITE=2,OPEN_EXISTING=1,FILE_ATTRIBUTE_NORMAL=1,FILE_FLAG_OVERLAPPED=4,FALSE=0,HIDP_STATUS_SUCCESS=1;
constexpr DWORD ERROR_MORE_DATA=234,ERROR_NO_MORE_ITEMS=259,ERROR_OPERATION_ABORTED=995,ERROR_TIMEOUT=1460,ERROR_WRITE_FAULT=29;
constexpr GUID kYeManGuidDeviceInterfaceHid=0;constexpr USHORT kMsiClawVendorId=0x0db0,kMsiClawPidXInput=0x1901,kMsiClawPidDInput=0x1902;
struct SP_DEVICE_INTERFACE_DATA{DWORD cbSize=0;unsigned index=0;};struct SP_DEVINFO_DATA{DWORD cbSize=0;};struct SP_DEVICE_INTERFACE_DETAIL_DATA_W{DWORD cbSize=0;wchar_t DevicePath[160]{};};
struct HIDD_ATTRIBUTES{DWORD Size=0;USHORT VendorID=0,ProductID=0,VersionNumber=0;};struct HIDP_CAPS{USHORT UsagePage=0,Usage=0,OutputReportByteLength=0;};using PHIDP_PREPARSED_DATA=int*;
enum class YmccFamily{Other,MsiClaw};struct Machine{YmccFamily family=YmccFamily::MsiClaw;std::string manufacturer="MICRO-STAR INTERNATIONAL CO., LTD.",product="MS-1T91",deviceClass="HandheldCompanion.Devices.ClawCG3EM";bool resolved=true;}g_machineIdentity;
static bool g_inputHostReleaseQuarantined=false,g_msiM12RemapDone=false;
static std::atomic<bool>g_msiNativeRearDemand{true},g_shortcutRecordingActive{false},g_exitRequested{false},g_inputCaptureStop{false},g_msiDinputRouteDinputArmed{false},g_msiDinputReturnOwed{false},g_oemKeyHooksActive{true};
static bool powerReady=true;static uint64_t powerGeneration=2,tick=100;
struct {bool virtualTargetEnabled=false;}g_realStickTest;enum class OemChordProfileId{Other,Msi};static std::atomic<int>g_oemBackProfileId{static_cast<int>(OemChordProfileId::Msi)};static void* g_oemBackHook=reinterpret_cast<void*>(1);static std::atomic<uint64_t>g_msiFeedbackModeGeneration{1};
static bool hardwareWriteAllowed(){return powerReady;}static uint64_t currentPowerGeneration(){return powerGeneration;}static uint64_t GetTickCount64(){return tick;}
struct Endpoint{USHORT vendor=0x0db0,product=0x1901,firmware=0x411,page=0xffa0,usage=1,outputBytes=64;bool sizeOk=true,detailOk=true,openOk=true,attrOk=true,prepOk=true,capsOk=true,pathVendor=true;};
static std::vector<Endpoint>endpoints;static bool classOk=true;static DWORD lastError=0,endError=ERROR_NO_MORE_ITEMS;static unsigned failureMask=0,shortMask=0,retainMask=0,timeoutMask=0,writeIndex=0;static std::vector<std::string>calls;static std::vector<std::array<BYTE,64>>reports;static std::vector<json>logs;static std::function<void(unsigned)>afterWrite;static std::map<int,int>openCount,closeCount,prepCount,freePrepCount;
static void ymccResolveMachineIdentityOnce(){calls.push_back("resolve");}
@@AUTHORITY@@
static DWORD GetLastError(){return lastError;}
static HDEVINFO SetupDiGetClassDevsW(const GUID*,void*,void*,int){calls.push_back("class");lastError=5;return classOk?1:INVALID_HANDLE_VALUE;}
static bool SetupDiEnumDeviceInterfaces(HDEVINFO,void*,const GUID*,DWORD index,SP_DEVICE_INTERFACE_DATA* p){calls.push_back("enum:"+std::to_string(index));if(index>=endpoints.size()){lastError=endError;return false;}p->index=index;return true;}
static bool SetupDiGetDeviceInterfaceDetailW(HDEVINFO,SP_DEVICE_INTERFACE_DATA* i,SP_DEVICE_INTERFACE_DETAIL_DATA_W* p,DWORD,DWORD* bytes,SP_DEVINFO_DATA*){auto&e=endpoints.at(i->index);calls.push_back(std::string(p?"detail:":"size:")+std::to_string(i->index));if(!p){if(bytes)*bytes=e.sizeOk?sizeof(SP_DEVICE_INTERFACE_DETAIL_DATA_W):0;return false;}if(!e.detailOk)return false;const auto name=std::to_wstring(i->index+1);std::copy(name.begin(),name.end(),p->DevicePath);p->DevicePath[name.size()]=0;return true;}
static bool msiPathMentionsVendor(const wchar_t* p){calls.push_back("path:"+std::string(p,p+wcslen(p)));return endpoints.at(std::stoi(std::wstring(p))-1).pathVendor;}
static HANDLE CreateFileW(const wchar_t* p,int,int,void*,int,int,void*){const int h=std::stoi(std::wstring(p));calls.push_back("open:"+std::to_string(h));if(!endpoints.at(h-1).openOk){lastError=5;return INVALID_HANDLE_VALUE;}openCount[h]++;return h;}
static bool HidD_GetAttributes(HANDLE h,HIDD_ATTRIBUTES*a){calls.push_back("attrs:"+std::to_string(h));auto&e=endpoints.at(h-1);a->VendorID=e.vendor;a->ProductID=e.product;a->VersionNumber=e.firmware;return e.attrOk;}
static bool HidD_GetPreparsedData(HANDLE h,PHIDP_PREPARSED_DATA*p){calls.push_back("prep:"+std::to_string(h));if(!endpoints.at(h-1).prepOk)return false;*p=reinterpret_cast<int*>(static_cast<intptr_t>(h));prepCount[h]++;return true;}
static int HidP_GetCaps(PHIDP_PREPARSED_DATA p,HIDP_CAPS*c){const int h=static_cast<int>(reinterpret_cast<intptr_t>(p));calls.push_back("caps:"+std::to_string(h));auto&e=endpoints.at(h-1);c->UsagePage=e.page;c->Usage=e.usage;c->OutputReportByteLength=e.outputBytes;return e.capsOk?HIDP_STATUS_SUCCESS:0;}
static bool HidD_FreePreparsedData(PHIDP_PREPARSED_DATA p){const int h=static_cast<int>(reinterpret_cast<intptr_t>(p));calls.push_back("free:"+std::to_string(h));freePrepCount[h]++;return true;}
static bool CloseHandle(HANDLE h){calls.push_back("close:"+std::to_string(h));closeCount[h]++;return true;}static bool SetupDiDestroyDeviceInfoList(HDEVINFO){calls.push_back("destroy");return true;}
static BOOL WriteFile(HANDLE h,const void*data,DWORD length,DWORD*written,void*){const unsigned slot=writeIndex++;calls.push_back("write:"+std::to_string(h)+":"+std::to_string(length));if(length!=64)throw std::runtime_error("wrong report size");std::array<BYTE,64> p{};std::memcpy(p.data(),data,64);reports.push_back(p);const bool ok=(failureMask&(1u<<slot))==0;*written=(shortMask&(1u<<slot))?63:ok?64:0;lastError=ok?0:5;if(afterWrite)afterWrite(slot);return ok;}
struct CommandResult{bool ok=false,timedOut=false,handleRetained=false;DWORD written=0,lastError=0;};
static CommandResult msiClawCommandWriteBounded(HANDLE h,const BYTE*p,size_t length){const unsigned slot=writeIndex;DWORD written=0;const bool ok=WriteFile(h,p,static_cast<DWORD>(length),&written,nullptr)!=FALSE;return {ok&&written==64,(timeoutMask&(1u<<slot))!=0,(retainMask&(1u<<slot))!=0,written,GetLastError()};}
static void Sleep(DWORD ms){calls.push_back("sleep:"+std::to_string(ms));}
static std::string W2U(const std::wstring&s){return std::string(s.begin(),s.end());}
static void appendNativeLifecycleLog(const char*name,json value){value["event"]=name;logs.push_back(std::move(value));}
// Simulate the shared power owner across the real preparation calls.
static bool readSharedSystemPower(){return powerReady;}
static int g_sharedPowerRevocations=0;
namespace ymcc::inputHost::sharedPower {
enum class Use {Input};
struct Scope {
 uint64_t generation=powerGeneration;
 bool current()const{return powerReady&&generation==powerGeneration;}
 static std::shared_ptr<Scope> create(bool(*ready)(),int&,bool,Use){return ready()?std::make_shared<Scope>():nullptr;}
};
}
static std::shared_ptr<ymcc::inputHost::sharedPower::Scope> t_inputHostRequestPower;
@@PRODUCTION@@
static unsigned checks=0,cases=0;
static void check(bool ok,const char*label){++checks;if(!ok)throw std::runtime_error(label);}static void test(const std::string&name,const std::function<void()>&body){body();++cases;std::cerr<<"PASS "<<name<<'\n';}
static void reset(){endpoints={Endpoint{}};classOk=true;lastError=0;endError=ERROR_NO_MORE_ITEMS;failureMask=shortMask=retainMask=timeoutMask=writeIndex=0;calls.clear();reports.clear();logs.clear();openCount.clear();closeCount.clear();prepCount.clear();freePrepCount.clear();afterWrite={};g_machineIdentity={};g_inputHostReleaseQuarantined=false;g_msiM12RemapDone=false;powerReady=true;++powerGeneration;tick=100;g_msiNativeRearDemand=true;g_shortcutRecordingActive=false;g_exitRequested=false;g_inputCaptureStop=false;g_msiDinputRouteDinputArmed=false;g_msiDinputReturnOwed=false;g_oemKeyHooksActive=true;g_realStickTest.virtualTargetEnabled=false;g_oemBackHook=reinterpret_cast<void*>(1);g_oemBackProfileId=static_cast<int>(OemChordProfileId::Msi);++g_msiFeedbackModeGeneration;}
struct Trace{std::vector<std::string>calls;std::vector<std::array<BYTE,64>>reports;bool result=false,cache=false;};
static void clearIo(){calls.clear();reports.clear();logs.clear();writeIndex=0;openCount.clear();closeCount.clear();prepCount.clear();freePrepCount.clear();}
static void balanced(){check(prepCount==freePrepCount,"preparsed data leaked");for(const auto&[h,count]:openCount)check(closeCount[h]==count,"endpoint handle leaked or double closed");}
static void model(const ymcc::capabilities::configuration::Model&m,std::string_view board){g_machineIdentity.deviceClass=m.deviceClass;g_machineIdentity.product=board;}
static void compareSd(const char*label){clearIo();g_msiM12RemapDone=false;Trace old;old.result=before::msiClawPrepareForVirtualStart();old.calls=calls;old.reports=reports;old.cache=g_msiM12RemapDone;clearIo();g_msiM12RemapDone=false;ymcc::msi::rearSdPreparation::Receipt receipt;const bool now=candidate::msiClawPrepareForVirtualStart(&receipt);check(now==old.result,label);check(old.calls==calls,"SD IO order differs");check(old.reports==reports,"SD exact wire bytes differ");check(old.cache==g_msiM12RemapDone,"SD cache differs");check(receipt.returned==now,"SD returned receipt differs");check(receipt.hardwareWriteIssued==!reports.empty(),"SD write issue dishonest");const auto fields=ymcc::msi::rearSdPreparation::fields<json>(receipt);check(!fields["mappingVerified"].get<bool>(),"write receipt became physical mapping proof");if(!reports.empty()){check(fields["capabilityId"]=="controller.configuration.msi.rear.dinput-buttons","SD total catalog receipt missing");check(fields["modelId"].get<std::string>()==ymcc::capabilities::configuration::rearModel(g_machineIdentity.deviceClass,g_machineIdentity.product)->deviceId,"SD exact model receipt missing");}balanced();}
static ymcc::msi::nativeRear::Token arm(bool old){ymcc::msi::nativeRear::Token token;if(old){before::g_msiNativeRearPlan.request(false,powerGeneration,tick,token);check(before::g_msiNativeRearPlan.request(true,powerGeneration,tick,token),"before plan not armed");}else{candidate::g_msiNativeRearPlan.request(false,powerGeneration,tick,token);check(candidate::g_msiNativeRearPlan.request(true,powerGeneration,tick,token),"candidate plan not armed");}return token;}
static void compareNative(const char*label){clearIo();const auto oldResult=before::msiNativeRearPrepareKeyboard(arm(true));const auto oldCalls=calls;const auto oldReports=reports;clearIo();const auto now=candidate::msiNativeRearPrepareKeyboard(arm(false));check(now==oldResult,label);check(calls==oldCalls,"native IO order differs");check(reports==oldReports,"native exact wire bytes differ");if(retainMask==0)balanced();else check(closeCount.empty(),"retained handle was closed by consumer");}
int main(){try{
 namespace total=ymcc::capabilities::configuration;using total::RearRoute;using Result=ymcc::msi::nativeRear::Result;
 test("frozen four-model all firmware enabled SD route consumes original reports",[]{for(const auto&m:total::rearModels)for(const auto b:m.boards)if(!b.empty())for(const auto&fw:total::rearFirmware)for(auto route:{RearRoute::DInputButtons}){
  total::RearEndpoint endpoint{0xdb0,0x1901,fw.value,0xffa0,1,64};const auto binding=total::bindRear(m.deviceClass,b,endpoint,route);check(binding.model==&m&&binding.firmware==&fw,"binding did not keep canonical references");const auto actual=total::consumeRear(binding,m.deviceClass,b,route),original=ymcc::msi::rearProtocol::reports(fw.value,route==RearRoute::DInputButtons?ymcc::msi::rearProtocol::Route::DInputButtons:ymcc::msi::rearProtocol::Route::XInputKeyboard);check(actual.valid&&actual.m1==original.m1&&actual.m2==original.m2&&actual.sync==original.sync,"total factory changed packet");
  auto bad=binding;auto copy=m;bad.model=&copy;check(!total::consumeRear(bad,m.deviceClass,b,route).valid,"copied model admitted");auto firmwareCopy=fw;bad=binding;bad.firmware=&firmwareCopy;check(!total::consumeRear(bad,m.deviceClass,b,route).valid,"copied firmware admitted");bad=binding;bad.endpoint.firmware=0;check(!total::consumeRear(bad,m.deviceClass,b,route).valid,"stale firmware admitted");check(!total::consumeRear(binding,"unknown",b,route).valid,"changed model admitted");check(!total::consumeRear(binding,m.deviceClass,"MS-UNKNOWN",route).valid,"changed board admitted");
 }});
 test("inactive native keyboard route remains record-only",[]{for(const auto&m:total::rearModels)for(auto b:m.boards)if(!b.empty())for(const auto&fw:total::rearFirmware){total::RearEndpoint e{0xdb0,0x1901,fw.value,0xffa0,1,64};check(!total::bindRear(m.deviceClass,b,e,RearRoute::XInputKeyboard).model,"inactive route became bound");}});
 test("all ushort firmware remain exact no nearest fallback",[]{for(unsigned fw=0;fw<=65535;++fw){total::RearEndpoint endpoint{0xdb0,0x1901,static_cast<uint16_t>(fw),0xffa0,1,64};const auto binding=total::bindRear(total::rearModels[0].deviceClass,"MS-1T41",endpoint,RearRoute::DInputButtons);check(bool(binding.firmware)==ymcc::msi::rearProtocol::knownFirmware(static_cast<uint16_t>(fw)),"unknown firmware admitted by total library");}});
 test("source protocol bad tuples and route aliases rejected",[]{total::RearEndpoint endpoint{0xdb0,0x1901,0x411,0xffa0,1,64};for(unsigned part=0;part<7;++part){auto bad=endpoint;if(part==0)bad.vendor=0;if(part==1)bad.product=0x1903;if(part==2)bad.usagePage=0xfff0;if(part==3)bad.usage=2;if(part==4)bad.outputBytes=63;if(part==5)bad.firmware=0x419;const auto binding=total::bindRear("HandheldCompanion.Devices.ClawCG3EM",part==6?"MS-UNKNOWN":"MS-1T91",bad,RearRoute::DInputButtons);check(!binding.model,"bad physical tuple admitted");}for(const auto name:{"ClawCG3EM","Other.ClawCG3EM","HandheldCompanion.Devices.ClawCG3EM.extra","HandheldCompanion.Devices.GPDWin3"})check(!total::bindRear(name,"MS-1T91",endpoint,RearRoute::DInputButtons).model,"alias inferred authority");endpoint.product=0x1902;endpoint.usagePage=0xfff0;endpoint.usage=0x40;check(total::bindRear("HandheldCompanion.Devices.ClawCG3EM","MS-1T91",endpoint,RearRoute::DInputButtons).model!=nullptr,"existing DInput endpoint rejected");check(!total::bindRear("HandheldCompanion.Devices.ClawCG3EM","MS-1T91",endpoint,RearRoute::XInputKeyboard).model,"DInput used by native keyboard route");});
 for(const auto&m:total::rearModels)for(auto b:m.boards)if(!b.empty())for(const auto&fw:total::rearFirmware){test("actual consumers "+std::string(m.deviceId)+" "+std::to_string(fw.value),[&]{reset();model(m,b);endpoints[0].firmware=fw.value;compareSd("SD result changed");const auto issued=reports;const auto receipt=candidate::msiClawPrepareForVirtualStart();check(receipt&&reports==issued,"cached SD rewrote firmware");reset();model(m,b);endpoints[0].firmware=fw.value;compareNative("native result changed");});}
 for(bool dinput:{false,true})test(dinput?"A8 0314 DInput":"A8 0314 XInput command endpoint", [=]{
  reset();g_machineIdentity.deviceClass="HandheldCompanion.Devices.ClawBZ2EM";g_machineIdentity.product="MS-1T8K";
  auto& e=endpoints[0];e.firmware=0x314;
  if(dinput){e.product=0x1902;e.page=0xfff0;e.usage=0x40;}
  ymcc::msi::rearSdPreparation::Receipt r;
  check(candidate::msiClawPrepareForVirtualStart(&r)&&r.firmware==0x314&&reports.size()==3,"A8 preparation");
  const auto expected=ymcc::msi::rearProtocol::reports(0x308,ymcc::msi::rearProtocol::Route::DInputButtons);
  check(reports[0]==expected.m1&&reports[1]==expected.m2&&reports[2]==expected.sync,"A8 wire bytes");
  check(candidate::msiClawPrepareForVirtualStart()&&reports.size()==3,"A8 cache");balanced();
 });
 test("0314 recipe isolated",[]{
  const auto cls="HandheldCompanion.Devices.ClawBZ2EM";
  total::RearEndpoint e{0xdb0,0x1902,0x314,0xfff0,0x40,64};
  const auto route=RearRoute::DInputButtons;
  auto binding=total::bindRear(cls,"MS-1T8K",e,route);
  check(binding.model&&binding.endpoint.firmware==0x314&&binding.firmware->value==0x308,"A8 identity");
  check(!total::consumeRear(binding,cls,"MS-1T8K-extra",route).valid,"board drift");
  check(!total::bindRear(cls,"MS-1T8K",e,RearRoute::XInputKeyboard).model,"keyboard route");
  check(!total::bindRear("HandheldCompanion.Devices.ClawCG3EM","MS-1T91",e,route).model,"other Claw");
  e.firmware=0x315;check(!total::bindRear(cls,"MS-1T8K",e,route).model,"neighbor firmware");
  check(total::nearestRearFirmware(0x314)==0x308&&total::nearestRearFirmware(0x419)==0x411,"nearest diagnostics");
 });
 for(unsigned fault=0;fault<14;++fault)test("actual discovery or source failure "+std::to_string(fault),[&]{reset();switch(fault){case 0:classOk=false;break;case 1:endpoints.clear();break;case 2:endpoints[0].sizeOk=false;break;case 3:endpoints[0].detailOk=false;break;case 4:endpoints[0].openOk=false;break;case 5:endpoints[0].attrOk=false;break;case 6:endpoints[0].prepOk=false;break;case 7:endpoints[0].capsOk=false;break;case 8:endpoints[0].vendor=0;break;case 9:endpoints[0].product=0x1903;break;case 10:endpoints[0].usage=2;break;case 11:endpoints[0].firmware=0x419;break;case 12:endpoints[0].product=0x1902;endpoints[0].page=0xfff0;endpoints[0].usage=0x40;break;case 13:g_inputHostReleaseQuarantined=true;break;}compareSd("discovery SD result changed");compareNative("discovery native result changed");});
 for(unsigned mask=1;mask<8;++mask)for(bool shortWrite:{false,true})test("actual partial write "+std::to_string(mask)+(shortWrite?" short":" failed"),[&]{reset();if(shortWrite)shortMask=mask;else failureMask=mask;compareSd("SD failure result changed");check(!g_msiM12RemapDone,"partial SD write cached success");compareNative("native failure result changed");});
 test("native unique-source selection and incomplete inventory never writes",[]{for(unsigned mode=0;mode<2;++mode){reset();if(mode==0)endpoints.push_back(Endpoint{});else endError=5;compareNative("native ambiguous source result changed");check(reports.empty(),"ambiguous native endpoint written");}});
 test("native pending buffers remain under existing command owner",[]{reset();retainMask=1;compareNative("retained result changed");check(reports.size()==(ymcc::msi::nativeRear::buildWritesEnabled?1u:0u),"retained write retried");reset();timeoutMask=1;compareNative("timeout result changed");check(reports.size()==(ymcc::msi::nativeRear::buildWritesEnabled?1u:0u),"timed out write retried");});
 test("native live power and mode changes stop later commands",[]{for(bool mode:{false,true}){reset();const auto startPower=powerGeneration,startMode=g_msiFeedbackModeGeneration.load();afterWrite=[mode](unsigned){if(mode)++g_msiFeedbackModeGeneration;else ++powerGeneration;};const auto old=before::msiNativeRearPrepareKeyboard(arm(true));const auto wire=reports;clearIo();powerGeneration=startPower;g_msiFeedbackModeGeneration=startMode;const auto now=candidate::msiNativeRearPrepareKeyboard(arm(false));check(old==now&&reports==wire&&reports.size()<=1,"native stale command continuation");balanced();}});
 test("wrong exact model and malformed output source stop SD before persistent writes",[]{reset();g_machineIdentity.deviceClass="HandheldCompanion.Devices.ClawA1M";ymcc::msi::rearSdPreparation::Receipt r;check(!candidate::msiClawPrepareForVirtualStart(&r)&&reports.empty()&&std::string(r.outcome)=="capability-source-not-bound","mismatched model/board wrote SD");balanced();reset();endpoints[0].outputBytes=63;check(!candidate::msiClawPrepareForVirtualStart(&r)&&reports.empty(),"short output capability wrote SD");balanced();});
 test("native binding failure is distinct from unknown firmware",[]{
#ifdef YMCC_MSI_NATIVE_REAR_KEYBOARD_EXPERIMENT
  reset();g_machineIdentity.deviceClass="HandheldCompanion.Devices.ClawA1M";check(candidate::msiNativeRearPrepareKeyboard(arm(false))==Result::Failed&&reports.empty(),"native mismatched model reached writer");check(!logs.empty()&&logs.back()["state"]=="capability-source-not-bound","native binding failure mislabeled firmware");balanced();
  reset();endpoints[0].firmware=0x419;check(candidate::msiNativeRearPrepareKeyboard(arm(false))==Result::Failed&&reports.empty(),"unknown native firmware reached writer");check(!logs.empty()&&logs.back()["state"]=="unknown-firmware-refused","unknown firmware label lost");balanced();
#endif
 });
 test("build lock and original gate block before native endpoint discovery",[]{reset();const auto facts=candidate::msiNativeRearFacts();check(ymcc::msi::nativeRear::allowed(facts),"fixture input gate not eligible");
#ifdef YMCC_MSI_NATIVE_REAR_KEYBOARD_EXPERIMENT
 check(ymcc::msi::nativeRear::buildWritesEnabled,"experiment fixture lost explicit build flag");
#else
 check(!ymcc::msi::nativeRear::buildWritesEnabled,"default build lock enabled");const auto result=candidate::msiNativeRearPrepareKeyboard(arm(false));check(result==Result::Cancelled&&calls.empty()&&reports.empty(),"default native consumer performed IO");
#endif
 });
 std::cout<<json{{"schemaVersion",1},{"status","PASS"},{"cases",cases},{"checks",checks},{"defaultNativeKeyboardWritesEnabled",false},{"fixtureExperimentCompiled",ymcc::msi::nativeRear::buildWritesEnabled},{"allHardwareFunctionsLinkedToMemoryFakes",true},{"physicalAcceptance",false},{"fullProductExecuted",false}}.dump()<<'\n';return 0;
}catch(const std::exception&e){std::cout<<json{{"status","FAIL"},{"cases",cases},{"checks",checks},{"error",e.what()}}.dump()<<'\n';return 1;}}