#define NOMINMAX
#include <windows.h>
#include <iostream>
#include <map>
#include <functional>
#include <optional>
#include "json.hpp"
using json=nlohmann::json;
using PowerWriteAdmissionRejected=std::runtime_error;
struct PowerPolicyWriteScope {bool live=true;bool publicationCurrent()const{return live;}} fixture_power;
using Handler=std::function<json(const json&,const PowerPolicyWriteScope*)>;
static Handler readControl,writeControl;
static void ipc_on_queued_power(std::string name,Handler fn){if(name.ends_with(".read"))readControl=fn;else writeControl=fn;}
namespace ymcc::bootmode{struct Platform{bool supported=true;};static Platform platform;static Platform readPlatform(){return platform;}}
static bool gpd=true,retire=false;
static bool win5MenuBoard(){return gpd;}
static bool win5MenuDiagnosticEnabled(){return true;}
static void appendNativeLifecycleLog(const char*,const json&){}
static std::map<std::string,DWORD> data;
static unsigned checks=0,writes=0;
static void check(bool v){++checks;if(!v){std::cerr<<checks<<" failed";std::exit(1);}}
static constexpr char fixture_nexus[]="UseNexusForGameBarEnabled",fixture_legacy[]="LegacyGamepadXboxGuideButtonEnabled";
static LSTATUS readFake(HKEY root,LPCWSTR path,LPCWSTR key,DWORD type,void*,DWORD* val,DWORD* size){
 check(root==HKEY_CURRENT_USER && std::wstring_view(path)==L"Software\\Microsoft\\GameBar" && type==RRF_RT_REG_DWORD && *size==4);
 auto name=std::wstring_view(key)==L"UseNexusForGameBarEnabled"?fixture_nexus:fixture_legacy;
 if(!data.count(name))return ERROR_FILE_NOT_FOUND;
 *val=data[name];return ERROR_SUCCESS;
}
#define RegGetValueW readFake
#include "registry.inc"
int main(){
 reg_registry();
 const json q={{"powerScope",{1,0,0}},{"powerPublicationRevision",5},{"enabled",false}};
 auto on=q;on["enabled"]=true;
 data[fixture_nexus]=0;
 check(readControl(q,&fixture_power)==json({{"desktop",0},{"legacyGuide",nullptr}}));
 check(writeControl(q,&fixture_power)==true&&writes==1&&data[fixture_legacy]==1);
 check(writeControl(q,&fixture_power)==true&&writes==1);
 check(writeControl(on,&fixture_power)==true&&writes==3&&data[fixture_nexus]==1&&data[fixture_legacy]==0);
 data[fixture_legacy]=2;bool invalid=false;
 try{writeControl(q,&fixture_power);}catch(const std::runtime_error&){invalid=true;}
 check(invalid&&writes==3);
 gpd=false;check(readControl(q,&fixture_power)==1&&writeControl(q,&fixture_power)==true&&writes==4&&data[fixture_legacy]==2);
 gpd=true;ymcc::bootmode::platform.supported=false;
 check(writeControl(on,&fixture_power)==true&&writes==5&&data[fixture_legacy]==2&&readControl(q,&fixture_power)==1);
 ymcc::bootmode::platform.supported=true;data[fixture_legacy]=0;retire=true;
 invalid=false;try{writeControl(q,&fixture_power);}catch(const std::runtime_error&){invalid=true;}
 check(invalid&&writes==6&&data[fixture_nexus]==0&&data[fixture_legacy]==0);
 fixture_power.live=true;retire=false;
 check(writeControl(q,&fixture_power)==true&&writes==7&&data[fixture_legacy]==1);
 check(readControl(q,&fixture_power)==json({{"desktop",0},{"legacyGuide",1}}));
 std::cout<<checks<<" checks; simulated writes="<<writes<<"; real Windows registry operations=0\n";
}
