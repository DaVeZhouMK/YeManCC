#include <atomic>
#include <cstring>
#include <iostream>
#include <string>
#include "json.hpp"
using json=nlohmann::json;
enum class PowerLifecycle { Ready, Hold };
enum class YmccFamily { Gpd, OneXPlayer, Rog };
struct { bool isolated=false; } g_aiFanMockSession;
static constexpr auto win5Class="HandheldCompanion.Devices.GPDWin5";
struct { bool resolved=true; YmccFamily family=YmccFamily::Gpd; std::string deviceClass=win5Class; } g_machineIdentity;
struct {
    unsigned epoch=0,productId=0,suppressTick=0;
    bool identityMatched=false,hasControl=false,hasStableInput=false,restoreRequired=false,suppressed=false,hidSeenAfterSuppress=false;
} g_rog;
struct { bool appliedKnown=false; } g_rogRemapThrottle;
static std::atomic g_powerLifecycle{PowerLifecycle::Ready};
static std::atomic g_inputReady{true},g_wakeHoldPhysicalUnhide{false},g_rogSessionOpsFakeActive{false},g_exitRequested{false};
static unsigned generation=1,probes=0,closes=0,binds=0,delays=0,writes=0,remaps=0;
static bool absent=true,renew=false,failProbe=false;
static std::string skip;
static const char* powerLifecycleName(PowerLifecycle){return "fixture";}
static void appendNativeLifecycleLog(const char*,const json&){}
static void rogRemapLog(const char*,const json& data){if(data.contains("skip"))skip=data.at("skip").get<std::string>();}
static bool rogRemapTerminalReason(const char* why){return !std::strcmp(why,"exit");}
struct RogRemapGuardScope { bool acquired=true; };
struct RogRemapBoundaryScope { explicit RogRemapBoundaryScope(unsigned){} bool entered=true; };
static constexpr unsigned kRogRemapTerminalWaitBudgetMs=1;
static void rogRemapNoteExitUnresolved(const char*){}
struct RogSessionOps {
    void closeSession(bool)const{++closes;}
    void ensureSession()const{++binds;}
    bool writeFace()const{++writes;return true;}
    void retryDelay()const{++delays;}
};
static const RogSessionOps& rogSessionOps(){static const RogSessionOps ops;return ops;}
static bool machineIsRogAllyFamily(){return g_machineIdentity.family==YmccFamily::Rog;}
static unsigned currentPowerGeneration(){return generation;}
static bool rogHideRetryHasNoCandidate(){++probes;if(renew)++generation;if(failProbe)throw 1;return absent;}
static bool rogEnsureRetrySession(const RogSessionOps&,bool*){++binds;return true;}
static void rogLogXboxFaceWrite(const char*,bool,bool,unsigned){}
static bool rogRemapCoreLocked(bool,const char*,bool,bool*){++remaps;return true;}
#include "win5-hide-rog-consumer.inc"

int main(){
    for(const std::string mode:{"absent","candidate-or-unknown","probe-failure","power-change","restore-debt","known-control","known-remap","unresolved","another-gpd","rog","boot"}){
        g_machineIdentity={};g_rog={};g_rogRemapThrottle={};
        generation=1;probes=closes=binds=delays=writes=remaps=0;skip.clear();
        absent=mode!="candidate-or-unknown";renew=mode=="power-change";failProbe=mode=="probe-failure";
        if(mode=="restore-debt")g_rog.restoreRequired=true;
        if(mode=="known-control")g_rog.hasControl=true;
        if(mode=="known-remap")g_rogRemapThrottle.appliedKnown=true;
        if(mode=="unresolved")g_machineIdentity.resolved=false;
        if(mode=="another-gpd")g_machineIdentity.deviceClass="OtherGpd";
        if(mode=="rog")g_machineIdentity.family=YmccFamily::Rog;
        const bool result=rogEnsureXboxFaceEnabled(mode=="boot"?"boot":"window-hidden");
        const bool bypass=mode=="absent";
        const bool shouldProbe=bypass||mode=="candidate-or-unknown"||mode=="probe-failure"||mode=="power-change";
        const bool pass=probes==unsigned(shouldProbe)&&(bypass?
            !result&&skip=="win5-no-rog-candidate-or-restore"&&!closes&&!binds&&!delays&&!writes&&!remaps:
            skip.empty()&&closes>0&&binds>0&&remaps==1&&(mode!="known-control"||(result&&writes==1)));
        std::cout << mode << ' ' << (pass?"PASS":"FAIL") << '\n';
        if(!pass)return 1;
    }
}
