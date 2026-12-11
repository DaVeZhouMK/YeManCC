// Extracted production policy reader. No live power-plan, registry or sleep operations.
#include <windows.h>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

static const GUID planA{1},planB{2};
static const GUID testButtonSubgroup{3},testButtonAction{4};
#define GUID_SYSTEM_BUTTON_SUBGROUP testButtonSubgroup
#define GUID_POWERBUTTON_ACTION testButtonAction
static constexpr unsigned ACCESS_AC_POWER_SETTING_INDEX=0,ACCESS_DC_POWER_SETTING_INDEX=1;
static unsigned checks=0;
static void check(bool ok,const char* what){++checks;if(!ok)throw std::runtime_error(what);}
namespace ymcc::powerSource {
struct Snapshot { bool known=true, readable=true; int ac=1; unsigned revision=1; };
static Snapshot current;
static unsigned queries=0;
static Snapshot snapshot(){++queries;return current;}
}
struct Ports {
    ULONG ac=1,dc=1;
    int editSide=-1;
    ULONG editValue=0;
    unsigned planReads=0,frees=0,acReads=0,dcReads=0,acPolicy=0,dcPolicy=0;
    bool denyAc=false,denyDc=false,failFirstAc=false,failConfirmAc=false;
    bool changePlanDuringPolicy=false,advanceSourceDuringPolicy=false;
    std::vector<std::string> trace;
    GUID* active=const_cast<GUID*>(&planA);
} ports;
static DWORD fakePowerGetActiveScheme(HKEY,GUID** active){++ports.planReads;ports.trace.push_back("scheme");*active=ports.active;return ERROR_SUCCESS;}
static HLOCAL fakeLocalFree(HLOCAL ptr){check(ptr==&planA || ptr==&planB,"free only returned scheme token");++ports.frees;return nullptr;}
static DWORD readIndex(bool ac,HKEY,const GUID* scheme,const GUID* group,const GUID* setting,ULONG* value){
    check(IsEqualGUID(*scheme,planA) && IsEqualGUID(*group,GUID_SYSTEM_BUTTON_SUBGROUP) && IsEqualGUID(*setting,GUID_POWERBUTTON_ACTION),"read only original sampled scheme/button subgroup");
    auto& reads=ac?ports.acReads:ports.dcReads;++reads;ports.trace.push_back(ac?"ac":"dc");
    if (ac && ((reads==1 && ports.failFirstAc)||(reads==2 && ports.failConfirmAc)))return ERROR_NOT_FOUND;
    *value=ac?ports.ac:ports.dc;return ERROR_SUCCESS;
}
static DWORD fakePowerReadACValueIndex(HKEY k,const GUID* scheme,const GUID* group,const GUID* setting,ULONG* value){return readIndex(true,k,scheme,group,setting,value);}
static DWORD fakePowerReadDCValueIndex(HKEY k,const GUID* scheme,const GUID* group,const GUID* setting,ULONG* value){return readIndex(false,k,scheme,group,setting,value);}
static DWORD fakePowerSettingAccessCheck(unsigned side,const GUID* setting){
    check(IsEqualGUID(*setting,GUID_POWERBUTTON_ACTION),"check only button policy");
    const bool ac=side==ACCESS_AC_POWER_SETTING_INDEX;
    (ac?ports.acPolicy:ports.dcPolicy)++;ports.trace.push_back(ac?"policy-ac":"policy-dc");
    if (ports.editSide==(ac?0:1)) (ac?ports.ac:ports.dc)=ports.editValue;
    if(ports.changePlanDuringPolicy)ports.active=const_cast<GUID*>(&planB);
    if(ports.advanceSourceDuringPolicy)++ymcc::powerSource::current.revision;
    return (ac?ports.denyAc:ports.denyDc)?ERROR_ACCESS_DENIED:ERROR_SUCCESS;
}
#define PowerGetActiveScheme fakePowerGetActiveScheme
#define LocalFree fakeLocalFree
#define PowerReadACValueIndex fakePowerReadACValueIndex
#define PowerReadDCValueIndex fakePowerReadDCValueIndex
#define PowerSettingAccessCheck fakePowerSettingAccessCheck
#include "actual_button_reader.inc"

int main(){
    const auto reset=[](int ac=1){ports=Ports{};ymcc::powerSource::current={ac!=-1,true,ac,1};ymcc::powerSource::queries=0;};
    unsigned rows=0;
    const auto test=[&](const char* name,SgSleepMode expected){
        const auto observed=sgPowerButtonSleepMode();
        if(observed!=expected){std::cerr<<name<<": expected "<<static_cast<unsigned>(expected)<<", observed "<<static_cast<unsigned>(observed)<<'\n';throw std::runtime_error(name);}
        ++rows;
    };
    try{
        reset();test("stable AC ordinary sleep",SgSleepMode::S3);
        check(ports.acReads==2 && ports.dcReads==0 && ports.acPolicy==1 && ports.dcPolicy==0 && ports.planReads==2 && ports.frees==2 && ymcc::powerSource::queries==2,"stable AC uses only existing probes");
        reset(0);ports.dc=2;test("stable DC hibernation",SgSleepMode::S4);
        check(ports.dcReads==2 && ports.acReads==0 && ports.dcPolicy==1 && ports.acPolicy==0,"stable DC does not touch AC");
        reset(-1);test("unknown source with agreement",SgSleepMode::S3);
        check(ports.acReads==2 && ports.dcReads==2 && ports.acPolicy==1 && ports.dcPolicy==1,"unknown source verifies both sides");
        reset(-1);ports.ac=2;test("unknown source with mixed sleep/hibernate",SgSleepMode::Unknown);
        reset();ports.ac=4;test("display-off is not a sleep intent",SgSleepMode::ButtonActionNotSleep);
        reset();ports.ac=0;test("do nothing is not a sleep intent",SgSleepMode::ButtonActionNotSleep);
        reset();ports.denyAc=true;test("group policy denied",SgSleepMode::ButtonPolicyUnconfirmed);
        reset();ports.changePlanDuringPolicy=true;test("active plan changed under same power receipt",SgSleepMode::Unknown);
        reset();ports.advanceSourceDuringPolicy=true;test("power source revision changed even when AC agrees",SgSleepMode::Unknown);
        reset();ports.failFirstAc=true;test("initial AC read lost",SgSleepMode::Unknown);
        reset();ports.failConfirmAc=true;test("confirming AC read lost",SgSleepMode::Unknown);
        reset();ports.editSide=0;ports.editValue=2;test("same-plan AC sleep becomes S4 during policy read",SgSleepMode::Unknown);
        reset(0);ports.editSide=1;ports.editValue=4;test("same-plan DC sleep becomes display-off during policy read",SgSleepMode::Unknown);
        reset(-1);ports.editSide=1;ports.editValue=2;test("same-plan unknown source lost AC/DC agreement during policy read",SgSleepMode::Unknown);
        reset();ports.editSide=0;ports.editValue=1;test("same-plan no-op edit leaves sleep unchanged",SgSleepMode::S3);
        check(ports.trace==std::vector<std::string>({"scheme","ac","policy-ac","ac","scheme"}),"actual policy and index readback order; no extra probes");
        std::cout<<"{\"status\":\"passed\",\"cases\":"<<rows<<",\"checks\":"<<checks<<",\"realWindowsPowerCalls\":0}\n";return 0;
    }catch(const std::exception& e){std::cerr<<"FAIL after "<<rows<<" cases: "<<e.what()<<'\n';return 1;}
}
